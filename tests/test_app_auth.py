import hmac
import json
import os
import stat
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone

import pytest

from trading_agent import app_auth, app_feed, cli
from trading_agent.app_auth import Authenticator, add_device, list_devices, revoke


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def test_add_returns_a_long_secret_and_stores_only_a_hash(tmp_path):
    secret = add_device(tmp_path, "phone")
    assert len(secret) >= 43
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    assert secret not in path.read_text(encoding="utf-8")
    assert "phone" in path.read_text(encoding="utf-8")
    if os.name != "nt":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert list_devices(tmp_path)[0].keys() == {"name", "created", "pubkey", "confirmed"}


def test_correct_secret_accepted_wrong_or_missing_rejected(tmp_path):
    secret = add_device(tmp_path, "phone")
    auth = Authenticator(tmp_path)
    assert auth.check(secret, "1.1.1.1") == ("phone", 200)
    assert auth.check("wrong", "1.1.1.1") == (None, 401)
    assert auth.check(None, "1.1.1.1") == (None, 401)
    assert auth.check("", "1.1.1.1") == (None, 401)


def test_comparison_is_timing_safe(tmp_path, monkeypatch):
    secret = add_device(tmp_path, "phone")
    calls = []
    real = hmac.compare_digest
    monkeypatch.setattr(app_auth.hmac, "compare_digest", lambda a, b: calls.append(1) or real(a, b))
    assert Authenticator(tmp_path).check(secret, "c")[1] == 200
    assert calls


def test_five_failures_lock_the_client_for_fifteen_minutes_then_release(tmp_path):
    secret = add_device(tmp_path, "phone")
    clock = Clock()
    auth = Authenticator(tmp_path, clock=clock)
    for _ in range(5):
        assert auth.check("bad", "9.9.9.9") == (None, 401)
    assert auth.check("bad", "9.9.9.9") == (None, 429)   # a failing caller is locked out ...
    assert auth.check(secret, "9.9.9.9") == ("phone", 200)   # ... the right secret never is
    clock.t += 899
    assert auth.check("bad", "9.9.9.9")[1] == 429
    clock.t += 2
    assert auth.check("bad", "9.9.9.9") == (None, 401)   # released: counted again from zero


def test_lockout_is_per_client_address(tmp_path):
    secret = add_device(tmp_path, "phone")
    auth = Authenticator(tmp_path, clock=Clock())
    for _ in range(5):
        auth.check("bad", "9.9.9.9")
    assert auth.check("bad", "9.9.9.9")[1] == 429
    assert auth.check("bad", "8.8.8.8")[1] == 401   # another address is not locked
    assert auth.check(secret, "8.8.8.8") == ("phone", 200)


def test_failures_older_than_ten_minutes_do_not_count(tmp_path):
    secret = add_device(tmp_path, "phone")
    clock = Clock()
    auth = Authenticator(tmp_path, clock=clock)
    for _ in range(4):
        auth.check("bad", "c")
    clock.t += 601
    auth.check("bad", "c")
    assert auth.check(secret, "c")[1] == 200


def test_rate_limit_61st_request_in_a_minute_gets_429(tmp_path):
    secret = add_device(tmp_path, "phone")
    clock = Clock()
    auth = Authenticator(tmp_path, clock=clock)
    for _ in range(60):
        assert auth.check(secret, "c")[1] == 200
    assert auth.check(secret, "c") == (None, 429)
    clock.t += 61
    assert auth.check(secret, "c")[1] == 200


def test_revoke_one_and_all(tmp_path):
    a = add_device(tmp_path, "a")
    b = add_device(tmp_path, "b")
    assert revoke(tmp_path, "a") == 1
    assert Authenticator(tmp_path).check(a, "c") == (None, 401)
    assert Authenticator(tmp_path).check(b, "c")[1] == 200
    assert revoke(tmp_path, "nobody") == 0
    add_device(tmp_path, "c")
    assert revoke(tmp_path, all_=True) == 2
    assert list_devices(tmp_path) == []


def test_duplicate_name_is_refused(tmp_path):
    add_device(tmp_path, "phone")
    with pytest.raises(ValueError):
        add_device(tmp_path, "phone")
    assert len(list_devices(tmp_path)) == 1


def test_garbage_devices_file_means_nobody_is_accepted(tmp_path):
    app_feed.app_dir(tmp_path).mkdir(exist_ok=True)
    (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).write_text("{not json", encoding="utf-8")
    assert Authenticator(tmp_path).check("anything", "c") == (None, 401)
    (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).write_text(json.dumps([1, "x", {"name": 5}]), encoding="utf-8")
    assert Authenticator(tmp_path).check("anything", "c") == (None, 401)
    assert list_devices(tmp_path) == []


def test_cli_add_list_revoke_use_the_given_state_folder(tmp_path, capsys):
    state = str(tmp_path)
    assert cli.main(["app-device", "--state-dir", state, "add", "phone"]) == 0
    out = capsys.readouterr().out
    assert "Copy it now; it is not shown again." in out
    stored = json.loads((app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_text(encoding="utf-8"))
    secret_in_output = [w for w in out.split() if len(w) >= 43][0]
    assert secret_in_output not in json.dumps(stored)
    assert Authenticator(tmp_path).check(secret_in_output, "c")[0] == "phone"
    assert cli.main(["app-device", "--state-dir", state, "list"]) == 0
    listing = capsys.readouterr().out
    assert "phone" in listing and secret_in_output not in listing
    assert cli.main(["app-device", "--state-dir", state, "add", "phone"]) == 1
    assert cli.main(["app-device", "--state-dir", state, "revoke", "phone"]) == 0
    assert cli.main(["app-device", "--state-dir", state, "revoke", "phone"]) == 1
    cli.main(["app-device", "--state-dir", state, "add", "x"])
    assert cli.main(["app-device", "--state-dir", state, "revoke", "--all"]) == 0
    assert list_devices(tmp_path) == []


def test_bad_input_is_a_counted_401_never_a_crash(tmp_path):
    secret = add_device(tmp_path, "phone")
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    rows = json.loads(path.read_text(encoding="utf-8"))
    rows.append({"name": "evil", "hash": "é", "created": "2026-01-01"})
    path.write_text(json.dumps(rows), encoding="utf-8")
    assert [d["name"] for d in list_devices(tmp_path)] == ["phone"]   # non-hex hash row dropped
    auth = Authenticator(tmp_path, clock=Clock())
    for _ in range(5):
        assert auth.check("\ud800", "c") == (None, 401)   # lone surrogate
    assert auth.check("bad", "c") == (None, 429)   # the attempts counted toward lockout
    assert auth.check(secret, "c") == ("phone", 200)


def test_limited_results_never_carry_a_device_name(tmp_path):
    secret = add_device(tmp_path, "phone")
    auth = Authenticator(tmp_path, clock=Clock())
    for _ in range(60):
        auth.check(secret, "c")
    assert auth.check(secret, "c") == (None, 429)


def test_unreadable_devices_file_is_never_overwritten(tmp_path, monkeypatch):
    add_device(tmp_path, "keep")
    before = (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_bytes()

    def boom(self, *a, **k):
        raise PermissionError("locked")

    monkeypatch.setattr(app_auth.Path, "read_text", boom)
    with pytest.raises(RuntimeError):
        add_device(tmp_path, "new")
    with pytest.raises(RuntimeError):
        revoke(tmp_path, all_=True)
    assert Authenticator(tmp_path).check("x", "c") == (None, 401)
    monkeypatch.undo()
    assert (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_bytes() == before


def test_lockout_memory_is_bounded(tmp_path, monkeypatch):
    monkeypatch.setattr(app_auth, "MAX_TRACKED", 10)
    clock = Clock()
    auth = Authenticator(tmp_path, clock=clock)
    for i in range(50):
        auth.check("bad", f"ip{i}")
    assert len(auth._fails) <= 11
    for i in range(5):
        auth.check("bad", "target")
    clock.t += 2000   # everything expired: the next call sweeps it away
    for i in range(12):
        auth.check("bad", f"more{i}")
    assert len(auth._fails) <= 11 and len(auth._blocked) == 0


def test_cli_unreadable_devices_file_is_a_clean_error(tmp_path, monkeypatch, capsys):
    add_device(tmp_path, "keep")
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    before = path.read_bytes()

    def boom(self, *a, **k):
        raise PermissionError("locked")

    monkeypatch.setattr(app_auth.Path, "read_text", boom)
    state = str(tmp_path)
    for argv in (["add", "new"], ["revoke", "keep"], ["revoke", "--all"]):
        assert cli.main(["app-device", "--state-dir", state, *argv]) == 1
        err = capsys.readouterr().err
        assert "cannot read" in err and "Traceback" not in err and len(err.strip().splitlines()) == 1
    assert cli.main(["app-device", "--state-dir", state, "list"]) == 0
    monkeypatch.undo()
    assert path.read_bytes() == before


def test_devices_file_is_created_owner_only_on_every_platform(tmp_path, monkeypatch):
    modes = []
    real = os.open

    def spy(path, flags, mode=0o777, *a, **k):
        if flags & os.O_CREAT and not str(path).endswith(app_auth.LOCK_FILE):   # the lock file is checked on its own below
            modes.append(mode)
        return real(path, flags, mode, *a, **k)
    monkeypatch.setattr(os, "open", spy)
    add_device(tmp_path, "phone")
    revoke(tmp_path, "phone")
    assert (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).exists() and modes == [0o600, 0o600]


def test_devices_file_lives_in_state_app_owner_only_and_not_at_the_old_place(tmp_path, monkeypatch, capsys):
    from pathlib import Path
    modes, real = [], Path.mkdir

    def spy(self, mode=0o777, parents=False, exist_ok=False):
        modes.append((self.name, mode))
        return real(self, mode, parents, exist_ok)
    monkeypatch.setattr(Path, "mkdir", spy)
    assert cli.main(["app-device", "--state-dir", str(tmp_path), "add", "phone"]) == 0
    assert ("app", 0o700) in modes
    assert (tmp_path / "app" / "app_devices.json").is_file()
    assert [p.name for p in tmp_path.iterdir()] == ["app"]
    assert list_devices(tmp_path) == [{"name": "phone", "created": list_devices(tmp_path)[0]["created"], "pubkey": None, "confirmed": False}]


def test_cli_unwritable_app_folder_is_a_one_line_error_without_a_secret(tmp_path, monkeypatch, capsys):
    def boom(*a, **k):
        raise PermissionError(13, "denied", str(tmp_path / "app" / "x"))
    monkeypatch.setattr(os, "open", boom)
    assert cli.main(["app-device", "--state-dir", str(tmp_path), "add", "phone"]) == 1
    cap = capsys.readouterr()
    assert "Traceback" not in cap.err and len(cap.err.strip().splitlines()) == 1 and "PermissionError" in cap.err
    assert "not shown again" not in cap.out and cap.out.strip() == ""
    assert cli.main(["app-device", "--state-dir", str(tmp_path), "revoke", "phone"]) == 1


# ---- task 3: pairing window and one key per device ---------------------------------------------------------------

T0 = datetime(2026, 12, 14, 8, 0, tzinfo=timezone.utc)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _rows(tmp_path):
    return json.loads((app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_text(encoding="utf-8"))


def _write_rows(tmp_path, rows):
    d = app_feed.app_dir(tmp_path)
    d.mkdir(exist_ok=True)
    (d / app_auth.DEVICES_FILE).write_text(json.dumps(rows), encoding="utf-8")


def test_pairing_window_and_one_key_per_device(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert app_auth.set_pubkey(tmp_path, "nobody", "PUB", T0) == "no such device"
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0 + timedelta(seconds=601)) == "pairing window closed"
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0 + timedelta(seconds=599)) == "stored"
    assert app_auth.set_pubkey(tmp_path, "pixel", "OTHER", T0 + timedelta(seconds=10)) == "already paired"
    assert app_auth.pubkey_of(tmp_path, "pixel") == "PUB"


def test_window_boundary_599_stores_600_and_601_are_closed(tmp_path):
    assert app_auth.PAIR_WINDOW_S == 600
    for secs, want in ((599, "stored"), (600, "pairing window closed"), (601, "pairing window closed"), (0, "stored")):
        d = tmp_path / str(secs)
        add_device(d, "pixel", now=T0)
        assert app_auth.set_pubkey(d, "pixel", "PUB", T0 + timedelta(seconds=secs)) == want


def test_the_window_has_a_lower_bound_too(tmp_path):
    for secs, want in ((-61, "pairing window closed"), (-59, "stored"), (0, "stored")):
        d = tmp_path / f"n{-secs}"
        add_device(d, "pixel", now=T0)
        assert app_auth.set_pubkey(d, "pixel", "PUB", T0 + timedelta(seconds=secs)) == want


def test_pair_until_is_stored_as_utc_iso(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    assert _rows(tmp_path)[0]["pair_until"] == "2026-12-14T08:10:00+00:00"
    add_device(tmp_path, "other", now=datetime(2026, 12, 14, 13, 30, tzinfo=timezone(timedelta(hours=5, minutes=30))))
    assert _rows(tmp_path)[1]["pair_until"] == "2026-12-14T08:10:00+00:00"   # same instant, written in UTC


def test_a_naive_clock_is_refused(tmp_path):
    naive = datetime(2026, 12, 14, 8, 0)
    with pytest.raises(ValueError):
        add_device(tmp_path, "pixel", now=naive)
    assert list_devices(tmp_path) == []
    add_device(tmp_path, "pixel", now=T0)
    with pytest.raises(ValueError):
        app_auth.set_pubkey(tmp_path, "pixel", "PUB", naive)
    with pytest.raises(ValueError):
        app_auth.reopen_pairing(tmp_path, "pixel", naive)
    assert app_auth.pubkey_of(tmp_path, "pixel") is None


def test_storing_a_key_closes_the_window_and_refusals_store_nothing(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    for bad in ("", "x" * 201, "has space\n", "caf\u00e9", "tab\tx", None, 5, b"PUB"):
        assert app_auth.set_pubkey(tmp_path, "pixel", bad, T0) not in ("stored",)
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert app_auth.set_pubkey(tmp_path, "pixel", "A" * 200, T0) == "stored"
    assert _rows(tmp_path)[0].get("pair_until") in (None, "")
    app_auth.revoke(tmp_path, "pixel")
    add_device(tmp_path, "pixel", now=T0)
    assert app_auth.pubkey_of(tmp_path, "pixel") is None


def test_the_order_of_refusals(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0) == "stored"
    # paired AND window closed AND unknown name: each is reported in the stated order
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB2", T0 + timedelta(seconds=9999)) == "already paired"
    assert app_auth.set_pubkey(tmp_path, "nobody", "PUB2", T0 + timedelta(seconds=9999)) == "no such device"
    assert app_auth.set_pubkey(tmp_path, 5, "PUB2", T0) == "no such device"


def test_devices_from_before_this_change_still_log_in_and_cannot_pair(tmp_path):
    secret = "old-secret"
    _write_rows(tmp_path, [{"name": "old", "hash": app_auth._hash(secret), "created": "2026-10-01"}])
    assert Authenticator(tmp_path).check(secret, "c") == ("old", 200)
    assert app_auth.set_pubkey(tmp_path, "old", "PUB", T0) == "pairing window closed"
    assert app_auth.pubkey_of(tmp_path, "old") is None
    assert list_devices(tmp_path) == [{"name": "old", "created": "2026-10-01", "pubkey": None, "confirmed": False}]


@pytest.mark.parametrize("extra", [
    {"pair_until": 5, "pubkey": 5}, {"pair_until": ["x"], "pubkey": {"a": 1}}, {"pair_until": "garbage", "pubkey": None},
    {"pair_until": "2999-01-01T00:00:00", "pubkey": None},    # no timezone: not a valid window
    {"pair_until": "", "pubkey": ""}, {"pair_until": None, "pubkey": b"x".decode() * 300},
])
def test_rows_with_wrong_typed_new_fields_still_log_in_have_no_key_and_a_closed_window(tmp_path, extra):
    secret = "s3cret"
    _write_rows(tmp_path, [{"name": "odd", "hash": app_auth._hash(secret), "created": "2026-10-01", **extra}])
    assert Authenticator(tmp_path).check(secret, "c") == ("odd", 200)
    assert app_auth.pubkey_of(tmp_path, "odd") is None
    assert [d["pubkey"] for d in list_devices(tmp_path)] == [None]
    assert app_auth.set_pubkey(tmp_path, "odd", "PUB", T0) == "pairing window closed"
    new_secret = app_auth.reopen_pairing(tmp_path, "odd", T0)        # and the owner can repair it
    assert new_secret is not None
    assert app_auth.set_pubkey(tmp_path, "odd", "PUB", T0 + timedelta(seconds=1)) == "stored"
    assert Authenticator(tmp_path).check(secret, "c") == (None, 401)   # the old secret is dead,
    assert Authenticator(tmp_path).check(new_secret, "c")[0] == "odd"  # the new one works


def test_revoke_removes_the_key(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    assert app_auth.revoke(tmp_path, "pixel") == 1
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert "PUB" not in (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_text(encoding="utf-8")


def test_pair_again_clears_the_key_reopens_the_window_and_gives_a_new_secret(tmp_path):
    secret = add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    later = T0 + timedelta(days=3)
    new_secret = app_auth.reopen_pairing(tmp_path, "pixel", later)
    assert isinstance(new_secret, str) and new_secret != secret and len(new_secret) >= 43
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert Authenticator(tmp_path).check(secret, "c") == (None, 401)   # the old secret is dead at once
    assert Authenticator(tmp_path).check(new_secret, "c") == ("pixel", 200)
    assert app_auth.set_pubkey(tmp_path, "pixel", "NEW", later + timedelta(seconds=600)) == "pairing window closed"
    assert app_auth.set_pubkey(tmp_path, "pixel", "NEW", later + timedelta(seconds=599)) == "stored"
    assert app_auth.reopen_pairing(tmp_path, "nobody", later) is None


def test_add_for_an_existing_name_still_refuses_and_changes_nothing(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    before = (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_bytes()
    with pytest.raises(ValueError):
        add_device(tmp_path, "pixel", now=T0 + timedelta(hours=1))
    assert (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_bytes() == before


def test_the_devices_file_still_holds_the_secret_nowhere(tmp_path):
    secret = add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    assert secret not in (app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE).read_text(encoding="utf-8")


def test_unreadable_devices_file_is_not_overwritten_by_pairing_either(tmp_path, monkeypatch):
    add_device(tmp_path, "keep", now=T0)
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    before = path.read_bytes()

    def boom(self, *a, **k):
        raise PermissionError("locked")
    monkeypatch.setattr(app_auth.Path, "read_text", boom)
    with pytest.raises(RuntimeError):
        app_auth.set_pubkey(tmp_path, "keep", "PUB", T0)
    with pytest.raises(RuntimeError):
        app_auth.reopen_pairing(tmp_path, "keep", T0)
    monkeypatch.undo()
    assert path.read_bytes() == before


def test_concurrent_writers_in_threads_lose_no_row(tmp_path):
    errors = []

    def work(i):
        try:
            add_device(tmp_path, f"t{i}", now=T0)
            assert app_auth.set_pubkey(tmp_path, f"t{i}", f"PUB{i}", T0) == "stored"
        except Exception as e:  # noqa: BLE001
            errors.append(e)
    threads = [threading.Thread(target=work, args=(i,)) for i in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors
    assert {r["name"]: r["pubkey"] for r in _rows(tmp_path)} == {f"t{i}": f"PUB{i}" for i in range(40)}


_WORKER = """
import sys
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from trading_agent import app_auth
state, tag = Path(sys.argv[2]), sys.argv[3]
t0 = datetime(2026, 12, 14, 8, 0, tzinfo=timezone.utc)
for i in range(25):
    app_auth.add_device(state, f"{tag}{i}", now=t0)
    assert app_auth.set_pubkey(state, f"{tag}{i}", f"PUB-{tag}{i}", t0) == "stored"
    if i % 5 == 4:
        assert app_auth.revoke(state, f"{tag}{i - 1}") == 1
"""


def test_two_processes_writing_at_once_lose_no_row_and_the_file_always_parses(tmp_path):
    procs = [subprocess.Popen([sys.executable, "-c", _WORKER, ROOT, str(tmp_path), tag]) for tag in ("a", "b", "c")]
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    while any(p.poll() is None for p in procs):
        if path.exists():
            assert isinstance(json.loads(path.read_text(encoding="utf-8")), list)   # never half-written
    assert [p.returncode for p in procs] == [0, 0, 0]
    got = {r["name"]: r["pubkey"] for r in _rows(tmp_path)}
    want = {f"{t}{i}": f"PUB-{t}{i}" for t in "abc" for i in range(25) if not (i % 5 == 3)}
    assert got == want


def test_the_lock_file_lives_in_the_app_folder_owner_only(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    lock = app_feed.app_dir(tmp_path) / app_auth.LOCK_FILE
    assert lock.is_file()
    if os.name != "nt":
        assert stat.S_IMODE(lock.stat().st_mode) == 0o600


def test_app_auth_loads_no_crypto_and_no_qr_library():
    code = ("import sys\n"
            f"sys.path.insert(0, {ROOT!r})\n"
            "import trading_agent.app_auth\n"
            "print(','.join(m for m in ('cryptography', 'segno', 'trading_agent.app_keys') if m in sys.modules))\n")
    out = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, check=True)
    assert out.stdout.strip() == ""


# ---- task 3: the command line ------------------------------------------------------------------------------------

def _cli(tmp_path, *argv):
    return cli.main(["app-device", "--state-dir", str(tmp_path), *argv])


def test_cli_add_without_server_prints_the_secret_and_no_link(tmp_path, capsys):
    assert _cli(tmp_path, "add", "pixel") == 0
    out = capsys.readouterr().out
    assert "idev25://" not in out and "Pair within 10 minutes." in out and "Copy it now" in out


def test_cli_add_with_server_prints_a_warning_then_a_qr_of_a_percent_encoded_link(tmp_path, capsys, monkeypatch):
    import segno
    made = []
    real = segno.make
    monkeypatch.setattr(segno, "make", lambda data, *a, **k: made.append(data) or real(data, *a, **k))
    assert _cli(tmp_path, "add", "my phone&1", "--server", "https://box.example.ts.net:8789/x") == 0
    out = capsys.readouterr().out
    secret = [w for w in out.split() if len(w) >= 43][0]
    from urllib.parse import parse_qs, urlsplit
    assert len(made) == 1
    link = made[0]
    parts = urlsplit(link)
    assert (parts.scheme, parts.netloc, parts.path) == ("idev25", "pair", "")
    q = parse_qs(parts.query, strict_parsing=True)
    assert q == {"name": ["my phone&1"], "secret": [secret], "server": ["https://box.example.ts.net:8789/x"],
                 "api": ["https://box.example.ts.net:8788/x"]}
    assert "&server=https%3A%2F%2Fbox.example.ts.net%3A8789%2Fx&api=https%3A%2F%2Fbox.example.ts.net%3A8788%2Fx" in link and "name=my+phone%261" in link
    assert "idev25://" not in out   # the link is drawn, not printed, while the QR works
    warn = "Anyone who can see this code can pair as this device. Show it only to your own phone."
    assert warn in out and "Pair within 10 minutes." in out
    assert out.index(warn) < out.index("\u2588" if "\u2588" in out else "\u2580") < out.index("Pair within 10 minutes.")
    assert Authenticator(tmp_path).check(secret, "c")[0] == "my phone&1"


@pytest.mark.parametrize("server", [
    "ftp://h/", "h.example", "//h", "http://", "https://", "https://u:p@h/", "https://u@h/", "https://h/?a=1", "https://h/#f",
    "https://h/" + "x" * 200, "javascript:alert(1)", "", "https://h:99999/", "https://h:abc/", "https://ex ample/", "https://h/\n",
])
def test_cli_add_refuses_a_bad_server_and_adds_nothing(tmp_path, capsys, server):
    assert _cli(tmp_path, "add", "pixel", "--server", server) == 1
    cap = capsys.readouterr()
    assert list_devices(tmp_path) == [] and "Traceback" not in cap.err and cap.out.strip() == ""
    assert len(cap.err.strip().splitlines()) == 1


@pytest.mark.parametrize("server", ["http://100.64.0.1:8789", "https://box.example.ts.net", "http://localhost:8789/", "https://[::1]:8789"])
def test_cli_add_accepts_http_and_https_with_a_host(tmp_path, capsys, server):
    assert _cli(tmp_path, "add", "pixel", "--server", server) == 0


def test_cli_without_segno_prints_the_link_as_text_and_exits_zero(tmp_path, capsys, monkeypatch):
    monkeypatch.setitem(sys.modules, "segno", None)   # makes `import segno` raise ImportError
    assert _cli(tmp_path, "add", "pixel", "--server", "https://h.example") == 0
    out = capsys.readouterr().out
    assert "idev25://pair?" in out and "pip install segno" in out and "Pair within 10 minutes." in out
    assert not any(ch in out for ch in "\u2588\u2580\u2584")


def test_cli_list_shows_the_fingerprint_or_no_key_yet(tmp_path, capsys):
    from trading_agent import app_keys
    import base64
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    pub = base64.b64encode(ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    add_device(tmp_path, "keyed")
    add_device(tmp_path, "bare")
    add_device(tmp_path, "broken")
    now = datetime.now(timezone.utc)
    assert app_auth.set_pubkey(tmp_path, "keyed", pub, now) == "stored"
    assert app_auth.set_pubkey(tmp_path, "broken", "NOT-A-KEY", now) == "stored"   # app_auth cannot check the curve
    assert _cli(tmp_path, "list") == 0
    lines = {ln.split()[0]: ln for ln in capsys.readouterr().out.splitlines()}
    assert lines["keyed"].endswith(f"key {app_keys.fingerprint(pub)} (NOT confirmed: cannot approve) {SCREEN_HINT}") and "(added " in lines["keyed"]
    assert lines["bare"].endswith("no key yet")
    assert lines["broken"].endswith("key unreadable")
    assert pub not in "".join(lines.values())


def test_cli_pair_again(tmp_path, capsys):
    secret = add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    assert _cli(tmp_path, "pair-again", "pixel") == 0
    out = capsys.readouterr().out
    assert "Pair within 10 minutes." in out and secret not in out   # the old secret is dead and never printed
    assert "NEW secret" in out and "old one has stopped working" in out
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert app_auth.set_pubkey(tmp_path, "pixel", "NEW", datetime.now(timezone.utc)) == "stored"
    assert _cli(tmp_path, "pair-again", "nobody") == 1
    assert capsys.readouterr().err.strip() != ""


def test_cli_pair_again_on_an_unreadable_file_is_a_clean_error(tmp_path, monkeypatch, capsys):
    add_device(tmp_path, "keep")

    def boom(self, *a, **k):
        raise PermissionError("locked")
    monkeypatch.setattr(app_auth.Path, "read_text", boom)
    assert _cli(tmp_path, "pair-again", "keep") == 1
    err = capsys.readouterr().err
    assert "cannot read" in err and "Traceback" not in err and len(err.strip().splitlines()) == 1


def test_server_scheme_and_host_are_lower_cased_in_the_link_and_the_path_is_kept(tmp_path, capsys, monkeypatch):
    import segno
    made = []
    real = segno.make
    monkeypatch.setattr(segno, "make", lambda data, *a, **k: made.append(data) or real(data, *a, **k))
    assert _cli(tmp_path, "add", "pixel", "--server", "HTTPS://Box.Example.TS.net:8789/Path/X") == 0
    from urllib.parse import parse_qs, urlsplit
    assert parse_qs(urlsplit(made[0]).query)["server"] == ["https://box.example.ts.net:8789/Path/X"]


def test_the_app_device_help_mentions_pair_again(capsys):
    with pytest.raises(SystemExit):
        cli.main(["--help"])
    out = capsys.readouterr().out
    line = next(ln for ln in out.splitlines() if "app-device" in ln and "{" not in ln)
    assert "pair-again" in out[out.index(line):out.index(line) + 600]


_AUDIT = """
import sys
sys.path.insert(0, sys.argv[1])
opened = []
sys.addaudithook(lambda ev, a: opened.append(str(a[0])) if ev == "open" else None)
from trading_agent import cli
state = sys.argv[2]
for argv in (["add", "pixel", "--server", "https://h.example"], ["list"], ["pair-again", "pixel"], ["revoke", "pixel"]):
    assert cli.main(["app-device", "--state-dir", state, *argv]) == 0, argv
print("\\n".join(opened))
"""


def test_app_device_never_opens_an_env_file(tmp_path):
    work = tmp_path / "work"
    work.mkdir()
    (work / ".env").write_text("GROWW_API_KEY=decoy\n", encoding="utf-8")
    out = subprocess.run([sys.executable, "-c", _AUDIT, ROOT, str(tmp_path / "state")], cwd=work, capture_output=True,
                         text=True, check=True)
    opened = [ln for ln in out.stdout.splitlines() if ln]
    assert opened   # the hook saw the devices file being opened, so it is really listening
    assert not any(ln.endswith(".env") for ln in opened)


# -- task 7, commit 1: nobody can lock the owner out of Stop ---------------------------------------------------------------
def test_a_valid_secret_is_never_refused_by_the_address_lockout(tmp_path):
    secret = add_device(tmp_path, "phone")
    auth = Authenticator(tmp_path, clock=Clock())
    for _ in range(5):
        assert auth.check("bad", "10.0.0.1")[1] == 401
    assert auth.check("bad", "10.0.0.1")[1] == 429
    assert auth.check(secret, "10.0.0.1", stop=True) == ("phone", 200)
    assert auth.check(secret, "10.0.0.1") == ("phone", 200)


def test_stop_has_its_own_bucket_of_ten_a_minute(tmp_path):
    secret = add_device(tmp_path, "phone")
    clock = Clock()
    auth = Authenticator(tmp_path, clock=clock)
    for _ in range(60):
        assert auth.check(secret, "c")[1] == 200
    assert auth.check(secret, "c") == (None, 429)   # the general bucket is used up ...
    for _ in range(10):
        assert auth.check(secret, "c", stop=True) == ("phone", 200)   # ... Stop is not
    assert auth.check(secret, "c", stop=True) == (None, 429)
    clock.t += 61
    assert auth.check(secret, "c", stop=True)[1] == 200
    assert auth.check(secret, "c")[1] == 200


def test_stops_do_not_use_up_the_general_bucket(tmp_path):
    secret = add_device(tmp_path, "phone")
    auth = Authenticator(tmp_path, clock=Clock())
    for _ in range(10):
        auth.check(secret, "c", stop=True)
    for _ in range(60):
        assert auth.check(secret, "c")[1] == 200


def _devices_path(tmp_path):
    return app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE


@pytest.mark.parametrize("text", ["{not json", "", '{"a": 1}', '"x"', "null"])
def test_strict_load_raises_on_a_corrupt_file_and_writers_never_overwrite_it(tmp_path, text):
    add_device(tmp_path, "keep")
    _devices_path(tmp_path).write_text(text, encoding="utf-8")
    with pytest.raises(RuntimeError):
        app_auth._load(tmp_path, strict=True)
    for call in (lambda: add_device(tmp_path, "new"), lambda: revoke(tmp_path, all_=True),
                 lambda: app_auth.set_pubkey(tmp_path, "keep", "AAAA", datetime.now(timezone.utc)),
                 lambda: app_auth.reopen_pairing(tmp_path, "keep", datetime.now(timezone.utc))):
        with pytest.raises(RuntimeError):
            call()
    assert _devices_path(tmp_path).read_text(encoding="utf-8") == text
    assert app_auth._load(tmp_path) == []   # a plain read accepts nobody
    assert Authenticator(tmp_path).check("x", "c") == (None, 401)


def _age(path):
    old = path.stat().st_mtime - 3600
    os.utime(path, (old, old))


def test_the_parsed_rows_are_cached_so_floods_do_not_reparse(tmp_path, monkeypatch):
    secret = add_device(tmp_path, "phone")
    _age(_devices_path(tmp_path))
    auth = Authenticator(tmp_path)
    assert auth.check("bad", "a")[1] == 401   # fills the cache
    loads = []
    real = json.loads
    monkeypatch.setattr(app_auth.json, "loads", lambda *a, **k: loads.append(1) or real(*a, **k))
    for i in range(50):
        assert auth.check(f"bad{i}", f"ip{i}")[1] == 401
    assert auth.check(secret, "z")[1] == 200
    assert loads == []


def test_a_changed_file_is_seen_on_the_next_request_revoke_is_immediate(tmp_path):
    secret = add_device(tmp_path, "phone")
    _age(_devices_path(tmp_path))
    auth = Authenticator(tmp_path, clock=Clock())
    assert auth.check(secret, "c")[1] == 200
    assert auth.check(secret, "c")[1] == 200   # served from the cache
    revoke(tmp_path, "phone")
    assert auth.check(secret, "c") == (None, 401)
    s2 = add_device(tmp_path, "again")
    assert auth.check(s2, "c") == ("again", 200)


def _rewrite_same_size_same_mtime(path, new_hash):
    rows = json.loads(path.read_text(encoding="utf-8"))
    rows[0]["hash"] = new_hash                      # same length of text
    st = path.stat()
    with open(path, "r+", encoding="utf-8") as f:   # in place: the same inode and size
        f.write(json.dumps(rows, indent=2))
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))   # and the same mtime: nothing in (mtime, size, inode) tells


def test_a_file_changed_in_the_same_clock_tick_with_the_same_size_is_not_missed_while_it_is_fresh(tmp_path, monkeypatch):
    first = add_device(tmp_path, "phone")
    path = _devices_path(tmp_path)
    mtime = path.stat().st_mtime_ns
    now = {"ns": mtime + 10_000_000}                # 10 ms after the write: inside the 50 ms rule
    monkeypatch.setattr(app_auth.time, "time_ns", lambda: now["ns"])
    auth = Authenticator(tmp_path, clock=Clock())
    assert auth.check(first, "c")[1] == 200         # a fresh file is read, and never cached
    _rewrite_same_size_same_mtime(path, app_auth._hash("second"))
    assert auth.check(first, "c") == (None, 401)    # seen at once: the cache did not hold the old rows
    assert auth.check("second", "c") == ("phone", 200)


def test_an_old_file_is_cached_and_that_is_exactly_what_the_fresh_rule_protects_against(tmp_path, monkeypatch):
    first = add_device(tmp_path, "phone")
    path = _devices_path(tmp_path)
    now = {"ns": path.stat().st_mtime_ns + 60_000_000}      # 60 ms: old enough to cache
    monkeypatch.setattr(app_auth.time, "time_ns", lambda: now["ns"])
    auth = Authenticator(tmp_path, clock=Clock())
    assert auth.check(first, "c")[1] == 200
    loads = []
    real = json.loads
    monkeypatch.setattr(app_auth.json, "loads", lambda *a, **k: loads.append(1) or real(*a, **k))
    assert auth.check(first, "c")[1] == 200 and loads == []     # served from the cache
    _rewrite_same_size_same_mtime(path, app_auth._hash("second"))
    assert auth.check(first, "c")[1] == 200                     # (the one case the stat key cannot see; the rule keeps it to files >= 50 ms old)


# -- task 7, commit 2: a new phone key cannot approve until the owner confirms it on the server ------------------------------
FP = "3f9a 77c1 0b2e 55d0"
SCREEN_HINT = "(compare with the phone; confirm only with the code from the phone's screen)"


def _fp_fn(key):
    if key == "BROKEN":
        raise ValueError("not a key")
    return FP if key == "PUB" else "0000 1111 2222 3333"


def test_a_new_key_is_stored_unconfirmed_and_cannot_approve(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    assert _rows(tmp_path)[0]["confirmed"] is False
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0) == "stored"
    assert app_auth.pubkey_of(tmp_path, "pixel") == "PUB"
    assert app_auth.approver_key_of(tmp_path, "pixel") is None
    assert app_auth.approver_key_of(tmp_path, "nobody") is None
    assert [d["confirmed"] for d in list_devices(tmp_path)] == [False]


def test_a_key_stored_before_this_change_is_not_confirmed(tmp_path):
    secret = add_device(tmp_path, "pixel", now=T0)
    rows = _rows(tmp_path)
    rows[0].pop("confirmed")
    rows[0]["pubkey"] = "PUB"
    _write_rows(tmp_path, rows)
    assert app_auth.pubkey_of(tmp_path, "pixel") == "PUB"
    assert app_auth.approver_key_of(tmp_path, "pixel") is None
    rows[0]["confirmed"] = "yes"   # only the boolean true counts
    _write_rows(tmp_path, rows)
    assert app_auth.approver_key_of(tmp_path, "pixel") is None
    assert Authenticator(tmp_path).check(secret, "c") == ("pixel", 200)   # still logs in, reads, stops


def test_confirm_key_answers_in_this_order_and_only_the_full_fingerprint_confirms(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    assert app_auth.confirm_key(tmp_path, "nobody", FP, _fp_fn) == "no such device"
    assert app_auth.confirm_key(tmp_path, "pixel", FP, _fp_fn) == "no key yet"
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    wrong = "the fingerprint does not match"
    for text in ("0000 1111 2222 3333", "3f9a 77c1 0b2e", "3f9a", "", " ", "3f9a77c10b2e55d", "3f9a77c10b2e55d00", "3f9a 77c1 0b2e 55d0 ab",
                 "zzzz 77c1 0b2e 55d0", "3f9a-77c1-0b2e-55d0", "3f9a\x00 77c1 0b2e 55d0"):
        assert app_auth.confirm_key(tmp_path, "pixel", text, _fp_fn) == wrong, text
        assert app_auth.approver_key_of(tmp_path, "pixel") is None
    assert app_auth.confirm_key(tmp_path, "pixel", "3F9A77C10B2E55D0", _fp_fn) == "confirmed"   # spaces and case do not matter
    assert app_auth.approver_key_of(tmp_path, "pixel") == "PUB"
    assert [d["confirmed"] for d in list_devices(tmp_path)] == [True]


def test_confirm_key_with_a_key_the_fingerprint_function_cannot_read_never_confirms(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "BROKEN", T0)
    assert app_auth.confirm_key(tmp_path, "pixel", FP, _fp_fn) == "the fingerprint does not match"
    assert app_auth.approver_key_of(tmp_path, "pixel") is None


def test_confirm_key_compares_in_constant_time(tmp_path, monkeypatch):
    add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    calls = []
    real = hmac.compare_digest
    monkeypatch.setattr(app_auth.hmac, "compare_digest", lambda a, b: calls.append(1) or real(a, b))
    app_auth.confirm_key(tmp_path, "pixel", "0000 1111 2222 3333", _fp_fn)
    assert calls


def test_confirm_key_on_a_corrupt_devices_file_changes_nothing(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    _devices_path(tmp_path).write_text("{oops", encoding="utf-8")
    with pytest.raises(RuntimeError):
        app_auth.confirm_key(tmp_path, "pixel", FP, _fp_fn)
    assert _devices_path(tmp_path).read_text(encoding="utf-8") == "{oops"


def test_pair_again_and_revoke_clear_the_confirmation(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0)
    assert app_auth.confirm_key(tmp_path, "pixel", FP, _fp_fn) == "confirmed"
    assert app_auth.reopen_pairing(tmp_path, "pixel", T0 + timedelta(hours=1)) is not None
    assert app_auth.approver_key_of(tmp_path, "pixel") is None and app_auth.pubkey_of(tmp_path, "pixel") is None
    assert _rows(tmp_path)[0]["confirmed"] is False
    assert app_auth.set_pubkey(tmp_path, "pixel", "PUB", T0 + timedelta(hours=1)) == "stored"
    assert app_auth.approver_key_of(tmp_path, "pixel") is None   # a new key starts unconfirmed
    app_auth.confirm_key(tmp_path, "pixel", FP, _fp_fn)
    assert app_auth.revoke(tmp_path, "pixel") == 1
    assert app_auth.approver_key_of(tmp_path, "pixel") is None


def test_cli_confirm_and_list(tmp_path, capsys):
    from trading_agent import app_keys
    pub = _real_pub()
    add_device(tmp_path, "pixel")
    assert _cli(tmp_path, "confirm", "pixel", "0000 0000 0000 0000") == 1
    assert "no key yet" in capsys.readouterr().err
    assert app_auth.set_pubkey(tmp_path, "pixel", pub, datetime.now(timezone.utc)) is not None
    fp = app_keys.fingerprint(pub)
    assert _cli(tmp_path, "list") == 0
    assert f"key {fp} (NOT confirmed: cannot approve) {SCREEN_HINT}" in capsys.readouterr().out
    assert _cli(tmp_path, "confirm", "pixel", "0000 0000 0000 0000") == 1
    cap = capsys.readouterr()
    assert "does not match" in cap.err and cap.out.strip() == "" and "Traceback" not in cap.err
    assert app_auth.approver_key_of(tmp_path, "pixel") is None
    assert _cli(tmp_path, "confirm", "nobody", fp) == 1
    assert "no such device" in capsys.readouterr().err
    assert _cli(tmp_path, "confirm", "pixel", fp.replace(" ", "").upper()) == 0
    out = capsys.readouterr().out
    assert "confirmed" in out and "can now approve" in out
    assert app_auth.approver_key_of(tmp_path, "pixel") == pub
    assert _cli(tmp_path, "list") == 0
    assert f"key {fp} (confirmed)" in capsys.readouterr().out


def _real_pub():
    import base64

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    return base64.b64encode(ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()


def test_cli_pair_again_gives_a_new_secret_and_says_so(tmp_path, capsys):
    old = add_device(tmp_path, "pixel", now=T0)
    assert _cli(tmp_path, "pair-again", "pixel") == 0
    out = capsys.readouterr().out
    new = [w for w in out.split() if len(w) >= 43][0]
    assert new != old and old not in out
    assert Authenticator(tmp_path).check(old, "c") == (None, 401)
    assert Authenticator(tmp_path).check(new, "c") == ("pixel", 200)
    assert "NEW secret" in out and "old one has stopped working" in out and "Copy it now" in out


def test_cli_pair_again_with_server_prints_the_pairing_code_like_add(tmp_path, capsys, monkeypatch):
    import segno
    made = []
    real = segno.make
    monkeypatch.setattr(segno, "make", lambda data, *a, **k: made.append(data) or real(data, *a, **k))
    add_device(tmp_path, "pixel", now=T0)
    assert _cli(tmp_path, "pair-again", "pixel", "--server", "https://box.example.ts.net:8789") == 0
    out = capsys.readouterr().out
    secret = [w for w in out.split() if len(w) >= 43 and "idev25" not in w][0]
    assert len(made) == 1 and secret in made[0]
    assert Authenticator(tmp_path).check(secret, "c") == ("pixel", 200)


def test_confirm_takes_the_code_typed_with_spaces_as_four_words(tmp_path, capsys):
    from trading_agent import app_keys
    pub = _real_pub()
    add_device(tmp_path, "pixel")
    app_auth.set_pubkey(tmp_path, "pixel", pub, datetime.now(timezone.utc))
    fp = app_keys.fingerprint(pub)
    assert _cli(tmp_path, "confirm", "pixel", *fp.split()) == 0
    assert app_auth.approver_key_of(tmp_path, "pixel") == pub
    assert _cli(tmp_path, "confirm", "pixel", "0000", "0000", "0000", "0000") == 1   # (already confirmed, a wrong code still refuses)
    assert "does not match" in capsys.readouterr().err


def test_a_request_stamped_before_the_window_opened_cannot_store_a_key(tmp_path):
    add_device(tmp_path, "pixel", now=T0)
    later = T0 + timedelta(hours=2)
    assert app_auth.reopen_pairing(tmp_path, "pixel", later) is not None
    before = later - timedelta(seconds=5)       # accepted with the old secret just before pair-again
    assert app_auth.set_pubkey(tmp_path, "pixel", "ATTACK", later + timedelta(seconds=1), before) == "pairing window closed"
    assert app_auth.pubkey_of(tmp_path, "pixel") is None
    assert app_auth.set_pubkey(tmp_path, "pixel", "REAL", later + timedelta(seconds=1), later) == "stored"      # at the opening: fine
    add_device(tmp_path, "other", now=later)
    # a stamp rounded down to the whole second is still the same moment
    assert app_auth.set_pubkey(tmp_path, "other", "K", later + timedelta(seconds=2), later - timedelta(milliseconds=900)) == "stored"


# -- fix round 2 ------------------------------------------------------------------------------------------------------------------
TAILNET_WARNING = "The phone app only connects to a Tailscale address such as http://100.x.y.z:8789."


@pytest.mark.parametrize("server", ["http://100.101.102.103:8789", "http://100.64.0.1:8789", "http://100.127.255.254:8789",
                                    "http://[fd7a:115c:a1e0::1]:8789"])
def test_a_tailscale_address_is_accepted_without_a_warning(tmp_path, capsys, server):
    assert _cli(tmp_path, "add", "pixel", "--server", server) == 0
    assert TAILNET_WARNING not in capsys.readouterr().err


@pytest.mark.parametrize("server", ["https://box.example.ts.net:8789", "http://localhost:8789/", "http://100.128.0.1:8789",
                                    "https://100.101.102.103:8789", "http://192.168.1.5:8789", "http://box.tail1234.ts.net:8789"])
def test_any_other_address_is_still_accepted_with_one_plain_warning_line(tmp_path, capsys, server):
    assert _cli(tmp_path, "add", "pixel", "--server", server) == 0
    err = capsys.readouterr().err
    assert err.strip().splitlines() == [TAILNET_WARNING] and list_devices(tmp_path)


def test_pair_again_warns_the_same_way_and_the_help_uses_the_tailnet_form(tmp_path, capsys):
    add_device(tmp_path, "pixel")
    assert _cli(tmp_path, "pair-again", "pixel", "--server", "https://box.example.ts.net") == 0
    assert capsys.readouterr().err.strip() == TAILNET_WARNING
    with pytest.raises(SystemExit):
        cli.main(["app-device", "add", "--help"])
    out = capsys.readouterr().out
    assert "http://100.101.102.103:8789" in out and "ts.net" not in out


def test_a_basic_credential_string_without_the_word_authorization_is_hidden():
    from trading_agent.app_feed import clean_text
    out = clean_text("sent Basic dXNlcjpwYXNzd29yZA== to the broker")
    assert "dXNlcjpwYXNz" not in out and "Basic" not in out
    assert clean_text("a basic rule applies") == "a basic rule applies"


# -- final fix wave: one device-name rule everywhere; the pairing link carries both addresses ----------------------------------
NAME_SENTENCE = "A device name is 1 to 40 ordinary characters with no space at the start or end."
BAD_NAMES = ["", " ", " padded", "padded ", "\tx", "x\n", "x" * 41, "bell\x07", "tab\tinside", "new\nline", "nul\x00", " x", "x y",
             "del\x7f"]


@pytest.mark.parametrize("name", BAD_NAMES)
def test_add_device_refuses_a_name_that_breaks_the_rule_and_stores_nothing(tmp_path, name):
    with pytest.raises(ValueError, match="1 to 40 ordinary characters"):
        add_device(tmp_path, name)
    assert list_devices(tmp_path) == []


@pytest.mark.parametrize("name", ["a", "x" * 40, "my phone&1", "Priya's Pixel 7", "pixel-7_pro", "péra", "电话"])
def test_add_device_accepts_a_plain_name_up_to_forty_characters(tmp_path, name):
    from trading_agent import app_requests
    secret = add_device(tmp_path, name)
    assert Authenticator(tmp_path).check(secret, "c") == (name, 200)
    app_requests._check_kind_device("stop", name)   # the request files accept every name this module accepts


def test_every_name_add_device_accepts_passes_the_request_file_rule(tmp_path):
    """The two rules are one family: the request rule may allow more (64), never less."""
    from trading_agent import app_requests
    accepted = 0
    for code in list(range(0, 0x3000)) + [0xA0, 0x2028, 0x2029, 0xFEFF, 0x200B, 0x1F600]:
        for name in (f"a{chr(code)}b", f"{chr(code)}a", f"a{chr(code)}", chr(code)):
            try:
                app_auth.check_device_name(name)
            except ValueError:
                continue
            accepted += 1
            app_requests._check_kind_device("review", name)
    assert accepted > 1000
    assert app_requests.MAX_DEVICE_CHARS >= app_auth.MAX_DEVICE_NAME_CHARS == 40


def test_the_duplicate_name_message_is_its_own(tmp_path):
    add_device(tmp_path, "phone")
    with pytest.raises(ValueError, match="already"):
        add_device(tmp_path, "phone")


@pytest.mark.parametrize("name", [" padded", "x" * 41, "bell\x07", "tab\tx", ""])
def test_cli_add_refuses_a_bad_name_with_one_plain_sentence(tmp_path, capsys, name):
    assert _cli(tmp_path, "add", name) == 1
    cap = capsys.readouterr()
    assert cap.err.strip() == NAME_SENTENCE and cap.out.strip() == "" and list_devices(tmp_path) == []


def test_cli_add_with_a_bad_name_and_a_server_prints_no_link(tmp_path, capsys):
    assert _cli(tmp_path, "add", "x" * 41, "--server", "http://100.101.102.103:8789") == 1
    cap = capsys.readouterr()
    assert cap.err.strip() == NAME_SENTENCE and "idev25://" not in cap.out and cap.out.strip() == ""


def test_a_name_stored_before_the_rule_still_reads_but_pairing_again_keeps_it(tmp_path):
    """Existing rows are never judged: they still authenticate (the read side); the runbook says to revoke and re-add."""
    odd = ["x" * 65, "padded ", "tab\tname"]
    secrets_ = {}
    for i, name in enumerate(odd):
        secrets_[name] = add_device(tmp_path, f"tmp{i}")
    path = app_feed.app_dir(tmp_path) / app_auth.DEVICES_FILE
    rows = json.loads(path.read_text(encoding="utf-8"))
    for row, name in zip(rows, odd):
        row["name"] = name
    path.write_text(json.dumps(rows), encoding="utf-8")
    for name, secret in secrets_.items():
        assert Authenticator(tmp_path).check(secret, "c") == (name, 200)
    assert app_auth.reopen_pairing(tmp_path, "padded ", T0) is not None


def _links(tmp_path, monkeypatch, *argv):
    import segno
    made = []
    real = segno.make
    monkeypatch.setattr(segno, "make", lambda data, *a, **k: made.append(data) or real(data, *a, **k))
    code = _cli(tmp_path, *argv)
    return code, made


def _query(link):
    from urllib.parse import parse_qs, urlsplit
    return parse_qs(urlsplit(link).query, strict_parsing=True)


def test_the_link_derives_the_read_address_from_the_actions_address(tmp_path, capsys, monkeypatch):
    code, made = _links(tmp_path, monkeypatch, "add", "pixel", "--server", "http://100.101.102.103:8789")
    assert code == 0 and len(made) == 1
    q = _query(made[0])
    secret = q["secret"][0]
    assert q == {"name": ["pixel"], "secret": [secret], "server": ["http://100.101.102.103:8789"], "api": ["http://100.101.102.103:8788"]}
    assert made[0].startswith("idev25://pair?name=pixel&secret=") and "&server=http%3A%2F%2F100.101.102.103%3A8789&api=http%3A%2F%2F100.101.102.103%3A8788" in made[0]


@pytest.mark.parametrize("server,api", [
    ("http://100.101.102.103", "http://100.101.102.103:8788"),
    ("http://100.101.102.103:9999", "http://100.101.102.103:8788"),
    ("http://[fd7a:115c:a1e0::1]:8789", "http://[fd7a:115c:a1e0::1]:8788"),
    ("HTTPS://Box.Example.TS.net:8789/x", "https://box.example.ts.net:8788/x"),
])
def test_the_derived_read_address_keeps_scheme_and_host_and_changes_only_the_port(tmp_path, capsys, monkeypatch, server, api):
    code, made = _links(tmp_path, monkeypatch, "add", "pixel", "--server", server)
    assert code == 0 and _query(made[0])["api"] == [api]


def test_an_explicit_api_address_is_used_as_given(tmp_path, capsys, monkeypatch):
    code, made = _links(tmp_path, monkeypatch, "add", "pixel", "--server", "http://100.101.102.103:8789", "--api", "http://100.101.102.104:9000")
    assert code == 0 and _query(made[0])["api"] == ["http://100.101.102.104:9000"]


@pytest.mark.parametrize("api", ["ftp://h/", "h.example", "http://", "https://u:p@h/", "https://h/?a=1", "https://h/#f", "http://h:99999/",
                                 "https://ex ample/", "", "javascript:alert(1)", "http://100.101.102.103/" + "x" * 200])
def test_a_bad_api_address_is_refused_and_adds_nothing(tmp_path, capsys, api):
    assert _cli(tmp_path, "add", "pixel", "--server", "http://100.101.102.103:8789", "--api", api) == 1
    cap = capsys.readouterr()
    assert list_devices(tmp_path) == [] and cap.out.strip() == "" and "Traceback" not in cap.err
    assert len(cap.err.strip().splitlines()) == 1 and "--api" in cap.err


def test_api_without_server_is_refused_and_adds_nothing(tmp_path, capsys):
    assert _cli(tmp_path, "add", "pixel", "--api", "http://100.101.102.103:8788") == 1
    cap = capsys.readouterr()
    assert list_devices(tmp_path) == [] and "--api needs --server" in cap.err and cap.out.strip() == ""


def test_a_non_tailnet_api_address_gets_the_same_one_line_warning(tmp_path, capsys):
    assert _cli(tmp_path, "add", "pixel", "--server", "http://100.101.102.103:8789", "--api", "https://box.example.ts.net:8788") == 0
    assert capsys.readouterr().err.strip().splitlines() == [TAILNET_WARNING]
    assert _cli(tmp_path, "add", "tablet", "--server", "https://box.example.ts.net:8789") == 0
    assert capsys.readouterr().err.strip().splitlines() == [TAILNET_WARNING]   # derived from a bad address: still one warning


def test_pair_again_link_carries_both_addresses_too(tmp_path, capsys, monkeypatch):
    add_device(tmp_path, "pixel", now=T0)
    code, made = _links(tmp_path, monkeypatch, "pair-again", "pixel", "--server", "http://100.101.102.103:8789")
    q = _query(made[0])
    assert code == 0 and q["server"] == ["http://100.101.102.103:8789"] and q["api"] == ["http://100.101.102.103:8788"]
    code, made = _links(tmp_path, monkeypatch, "pair-again", "pixel", "--server", "http://100.101.102.103:8789", "--api", "http://100.101.102.103:7000")
    assert code == 0 and _query(made[0])["api"] == ["http://100.101.102.103:7000"]
    assert _cli(tmp_path, "pair-again", "pixel", "--server", "http://100.101.102.103:8789", "--api", "ftp://x") == 1
    assert _cli(tmp_path, "pair-again", "pixel", "--api", "http://100.101.102.103:8788") == 1
