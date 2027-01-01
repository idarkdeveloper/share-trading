"""The server's self-update (trading_agent/self_update.py): real git repositories in a temp folder, with stand-ins for the
services, sudo, pip, GitHub's checks and the alerts. Nothing here reaches the network or a real systemd."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from trading_agent import self_update as su
from trading_agent.self_update import IST, SERVICES, SYSTEMCTL, WATCH, Done, Updater

ROOT = Path(__file__).resolve().parent.parent
EVENING = datetime(2026, 12, 11, 18, 0, tzinfo=IST)      # a Friday, after the quiet hours
GIT = ["git", "-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"]
DASH = "trading-agent-dashboard"
RESTART = ["sudo", "-n", SYSTEMCTL, "restart"]
START = ["sudo", "-n", *su.START_UPDATE]


def git(cwd: Path, *args: str) -> str:
    return subprocess.run([*GIT, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class Box:
    """A bare "GitHub", a developer's checkout that pushes to it, the server's checkout cloned from it, and a stand-in for
    everything that is not git: two enabled services that come up unless the commit is listed in ``broken``."""

    def __init__(self, tmp: Path):
        self.tmp, self.origin, self.dev, self.server = tmp, tmp / "origin.git", tmp / "dev", tmp / "server"
        self.state = self.server / "state"
        git(tmp, "init", "-q", "--bare", "-b", "master", str(self.origin))
        self.dev.mkdir()
        git(self.dev, "init", "-q", "-b", "master")
        git(self.dev, "remote", "add", "origin", str(self.origin))
        self.first = self.push({"app.py": "v1\n", "requirements.txt": "requests\n", ".gitignore": "state/\n.env\n"}, "first version")
        git(tmp, "clone", "-q", str(self.origin), str(self.server))
        self.now, self.t = EVENING, 0.0
        self.calls: list[list[str]] = []
        self.sent: list[tuple[str, str]] = []
        self.enabled = {WATCH, DASH}
        self.broken: set[str] = set()       # commits on which the watch never becomes active
        self.flapping: set[str] = set()     # commits on which the dashboard is a new process at every look
        self.silent: set[str] = set()       # commits on which the watch runs but never writes its alive file
        self.sudo_ok = self.pip_ok = True
        self.start_ok, self.timer_on = True, True      # may this user start the update unit; is its timer running
        self.first_error: str | None = None
        self.pid = {s: 100 + i for i, s in enumerate(SERVICES)}
        self.ci: dict[str, tuple[str, str]] = {}
        self.up = self.updater()

    def updater(self, **kw) -> Updater:
        args = dict(run=self.run, now=lambda: self.now, clock=lambda: self.t, sleep=self.sleep, python="python",
                    ci=lambda sha: self.ci.get(sha, ("passed", "2 checks passed")), notify=lambda s, b: self.sent.append((s, b)))
        return Updater(self.server, self.state, **{**args, **kw})

    def push(self, files: dict[str, str], message: str) -> str:
        for name, text in files.items():
            (self.dev / name).parent.mkdir(parents=True, exist_ok=True)
            (self.dev / name).write_text(text, encoding="utf-8")
        git(self.dev, "add", "-A")
        git(self.dev, "commit", "-q", "-m", message)
        git(self.dev, "push", "-q", "origin", "master")
        return git(self.dev, "rev-parse", "HEAD")

    def head(self) -> str:
        return git(self.server, "rev-parse", "HEAD")

    def sleep(self, seconds: float) -> None:
        self.t += seconds

    def restarts(self) -> list[str]:
        return [c[4] for c in self.calls if c[:4] == RESTART]

    def run(self, cmd, timeout: float = 60.0) -> Done:
        cmd = list(cmd)
        if cmd[0] == "git":
            p = subprocess.run([*GIT, *cmd[1:]], cwd=self.server, capture_output=True, text=True)
            return Done(p.returncode, p.stdout.strip(), p.stderr.strip())
        self.calls.append(cmd)
        if cmd[:2] == ["systemctl", "is-enabled"]:
            return Done(0, "enabled") if cmd[2] in self.enabled else Done(4, "not-found")
        if cmd == START:
            return Done(0) if self.start_ok else Done(1, "", "sudo: a password is required")
        if cmd == ["systemctl", "is-active", su.UPDATE_TIMER]:
            return Done(0, "active") if self.timer_on else Done(3, "inactive")
        if cmd[:2] == ["systemctl", "is-active"]:
            if cmd[2] not in self.enabled:
                return Done(3, "inactive")
            return Done(3, "activating") if cmd[2] == WATCH and self.head() in self.broken else Done(0, "active")
        if cmd[:2] == ["systemctl", "show"]:
            if cmd[-1] == DASH and self.head() in self.flapping:
                self.pid[DASH] += 1
            return Done(0, str(self.pid[cmd[-1]]))
        if cmd[:3] == ["sudo", "-n", "-l"]:
            return Done(0 if self.sudo_ok else 1, "", "" if self.sudo_ok else "sudo: a password is required")
        if cmd[:4] == RESTART:
            self.pid[cmd[4]] += 1000
            if cmd[4] == WATCH and self.head() not in self.broken | self.silent:
                self.state.mkdir(parents=True, exist_ok=True)
                at = self.now + timedelta(seconds=2)            # the new watch needs a moment to start
                (self.state / "watch_alive.json").write_text(json.dumps({"at": at.isoformat(timespec="seconds"),
                                                                         "last_error": self.first_error}), encoding="utf-8")
            return Done(0)
        if cmd[1:4] == ["-m", "pip", "install"]:
            return Done(0) if self.pip_ok else Done(1, "", "ERROR: No matching distribution found for nosuchpackage")
        raise AssertionError(f"unexpected command: {cmd}")


@pytest.fixture
def box(tmp_path):
    return Box(tmp_path)


# -- when it runs ---------------------------------------------------------------------------------------------------------
def test_quiet_hours_are_weekdays_from_8_to_half_past_4_ist_whatever_zone_the_clock_is_in():
    fri = lambda h, m: datetime(2026, 12, 11, h, m, tzinfo=IST)   # noqa: E731
    assert [su.quiet_hours(fri(h, m)) for h, m in ((7, 59), (8, 0), (12, 0), (16, 29), (16, 30), (23, 0))] == [False, True, True, True, False, False]
    assert not su.quiet_hours(datetime(2026, 12, 12, 12, 0, tzinfo=IST)) and not su.quiet_hours(datetime(2026, 12, 13, 12, 0, tzinfo=IST))
    assert su.quiet_hours(datetime(2026, 12, 11, 3, 0, tzinfo=timezone.utc))          # 08:30 IST on Friday
    assert not su.quiet_hours(datetime(2026, 12, 11, 20, 0, tzinfo=timezone.utc))      # 01:30 IST on Saturday


def test_in_market_hours_it_does_not_even_look_and_updates_once_they_end(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    box.now = datetime(2026, 12, 11, 12, 0, tzinfo=IST)
    out = box.up.run_once()
    assert out.result == "quiet" and out.ok and box.head() == box.first and box.calls == [] and not (box.state / su.STATE_FILE).exists()
    box.now = datetime(2026, 12, 11, 16, 30, tzinfo=IST)
    assert box.up.run_once().result == "updated" and box.head() == new


def test_now_skips_the_wait(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    box.now = datetime(2026, 12, 11, 12, 0, tzinfo=IST)
    assert box.up.run_once(force=True).result == "updated" and box.head() == new


# -- the ordinary update ----------------------------------------------------------------------------------------------------
def test_nothing_new_means_no_restart_and_no_alert(box):
    out = box.up.run_once()
    assert out.result == "up_to_date" and out.ok and box.restarts() == [] and box.sent == []
    assert json.loads((box.state / su.STATE_FILE).read_text())["last"]["result"] == "up_to_date"


def test_a_passed_commit_is_taken_the_enabled_services_restarted_and_the_owner_told(box):
    box.push({"app.py": "v2\n"}, "second version")
    new = box.push({"app.py": "v3\n"}, "Watch: say which step stalled")
    out = box.up.run_once()
    assert out.result == "updated" and out.ok and box.head() == new
    assert box.restarts() == [WATCH, DASH]                                   # the phone API is not installed here: left alone
    assert not any("pip" in c for c in box.calls)                            # requirements.txt did not change
    (subject, body), = box.sent
    assert subject == f"[SERVER] updated to {new[:7]}: Watch: say which step stalled"
    assert f"2 commits since {box.first[:7]}" in body and f"Restarted: {WATCH}, {DASH}." in body and "unit files" not in body
    st = json.loads((box.state / su.STATE_FILE).read_text())
    assert (st["current"], st["previous"], st["last"]["result"]) == (new, box.first, "updated")
    assert box.up.run_once().result == "up_to_date" and len(box.sent) == 1 and box.restarts() == [WATCH, DASH]


def test_requirements_are_installed_only_when_they_changed(box):
    box.push({"requirements.txt": "requests\npypdf\n"}, "needs pypdf")
    assert box.up.run_once().result == "updated"
    assert [c for c in box.calls if "pip" in c] == [["python", "-m", "pip", "install", "-q", "-r", "requirements.txt"]]
    assert "New requirements were installed." in box.sent[0][1]
    assert box.calls.index(["python", "-m", "pip", "install", "-q", "-r", "requirements.txt"]) < box.calls.index([*RESTART, WATCH])


def test_the_watchs_first_error_after_the_restart_is_passed_on(box):
    box.push({"app.py": "v2\n"}, "second version")
    box.first_error = "NSEError: 503 from the deals page"
    assert box.up.run_once().result == "updated"
    assert "first check after the restart reported: NSEError: 503 from the deals page" in box.sent[0][1]


def test_a_changed_unit_file_is_named_with_the_command_that_applies_it(box):
    box.push({"deploy/systemd/trading-agent-watch.service": "[Service]\nLimitNOFILE=65536\n", "app.py": "v2\n"}, "raise the file limit")
    assert box.up.run_once().result == "updated"
    assert ("sudo cp deploy/systemd/trading-agent-watch.service /etc/systemd/system/ && sudo systemctl daemon-reload "
            "&& sudo systemctl restart trading-agent-watch") in box.sent[0][1]


def test_unit_notes_treat_the_three_kinds_of_file_differently():
    assert su.unit_notes(["trading_agent/ui.py", "docs/runbook.md"]) == []
    plain, own, phone = su.unit_notes(["deploy/systemd/trading-agent-watch.service", "deploy/systemd/trading-agent-dashboard.service",
                                       "deploy/systemd/trading-agent-update.timer", "deploy/install-self-update.sh",
                                       "deploy/systemd/trading-agent-app-api.service"])
    assert "sudo systemctl restart trading-agent-watch trading-agent-dashboard" in plain and "app-api" not in plain and "trading-agent-update" not in plain
    assert own.endswith("sudo bash deploy/install-self-update.sh")
    assert "APP_API_HOST" in phone and "by hand" in phone and "sudo cp" not in phone
    ours, bridge = su.unit_notes(["deploy/systemd/trading-agent-app-actions.service", "deploy/systemd/trading-agent-app-bridge.service"])
    assert "APP_ACTIONS_HOST" in ours and "by hand" in ours and "sudo cp" not in ours
    assert "trading-agent-app-bridge" in bridge and "up to 5 minutes" in bridge and "kill -9" in bridge and "sudo cp" in bridge
    (only_timer,) = su.unit_notes(["deploy/systemd/trading-agent-update.timer"])
    assert "install-self-update.sh" in only_timer


def test_a_dry_run_says_what_it_would_do_and_changes_nothing(box):
    new = box.push({"app.py": "v2\n", "requirements.txt": "requests\npypdf\n"}, "second version")
    out = box.up.run_once(dry_run=True)
    assert out.result == "would_update" and f"{box.first[:7]} -> {new[:7]}" in out.detail and "requirements would be installed" in out.detail
    assert f"would restart {WATCH}, {DASH}" in out.detail
    assert out.facts == {"old": box.first, "new": new, "subject": "second version", "files": 2, "services": [WATCH, DASH], "requirements": True}
    assert box.head() == box.first and box.restarts() == [] and box.sent == [] and not (box.state / su.STATE_FILE).exists()


def test_a_dry_run_that_would_be_refused_says_why_and_sends_no_alert(box):
    box.push({"app.py": "v2\n"}, "second version")
    (box.server / "app.py").write_text("patched by hand on the server\n", encoding="utf-8")
    out = box.up.run_once(dry_run=True)
    assert out.result == "refused" and "app.py" in out.detail and box.sent == [] and not (box.state / su.STATE_FILE).exists()
    assert box.up.run_once().result == "refused" and len(box.sent) == 1      # the real run still says it, once


# -- the CI gate ----------------------------------------------------------------------------------------------------------
def test_a_commit_whose_checks_are_still_running_waits_and_says_so_once_after_two_hours(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    box.ci[new] = ("pending", "still running: test (3.15)")
    out = box.up.run_once()
    assert out.result == "waiting_ci" and out.ok and box.head() == box.first and box.sent == [] and box.restarts() == []
    box.now += timedelta(hours=1)
    assert box.up.run_once().result == "waiting_ci" and box.sent == []
    box.now += timedelta(hours=1, minutes=15)
    box.up.run_once()
    box.now += timedelta(minutes=15)
    box.up.run_once()
    (subject, body), = box.sent                                             # once, not every 15 minutes
    assert subject == f"[SERVER] update to {new[:7]} is still waiting" and "still running: test (3.15)" in body and box.first[:7] in body
    del box.ci[new]
    assert box.up.run_once().result == "updated" and box.head() == new
    assert "waiting" not in json.loads((box.state / su.STATE_FILE).read_text())


def test_failed_checks_keep_the_server_where_it_is_with_one_alert_until_a_commit_passes(box):
    bad = box.push({"app.py": "v2 broken\n"}, "second version")
    box.ci[bad] = ("failed", "failed: test (3.15)")
    for _ in range(3):
        out = box.up.run_once()
        assert out.result == "ci_failed" and out.ok and box.head() == box.first
    (subject, body), = box.sent
    assert subject == f"[SERVER] not updated: CI failed on {bad[:7]}" and "failed: test (3.15)" in body and f"stays on {box.first[:7]}" in body
    good = box.push({"app.py": "v3\n"}, "third version, fixed")
    assert box.up.run_once().result == "updated" and box.head() == good and box.restarts() == [WATCH, DASH]


def test_when_github_cannot_be_asked_nothing_is_taken(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    box.ci[new] = ("unknown", "could not read the CI results from GitHub (HTTPError: HTTP Error 403: rate limit exceeded)")
    assert box.up.run_once().result == "waiting_ci" and box.head() == box.first
    assert box.up.run_once(check_ci=False).result == "updated" and box.head() == new      # --no-ci is the owner's override


def payload(*runs):
    return {"check_runs": [{"name": n, "status": s, "conclusion": c, "started_at": at} for n, s, c, at in runs]}


def test_checks_pass_only_when_every_one_has_finished_well():
    seen = []

    def fetch(pages):
        return lambda url, token: seen.append((url, token)) or pages
    ok = payload(("lint", "completed", "success", "t1"), ("test (3.15)", "completed", "success", "t1"), ("docs", "completed", "skipped", "t1"))
    assert su.ci_state("me/repo", "abc", fetch=fetch(ok), token="tok") == ("passed", "3 checks passed")
    assert seen == [("https://api.github.com/repos/me/repo/commits/abc/check-runs?per_page=100", "tok")]
    assert su.ci_state("me/repo", "abc", fetch=fetch(payload(("lint", "completed", "success", "t1")))) == ("passed", "1 check passed")
    running = payload(("lint", "completed", "success", "t1"), ("test (3.15)", "in_progress", None, "t1"))
    assert su.ci_state("me/repo", "abc", fetch=fetch(running)) == ("pending", "still running: test (3.15)")
    for conclusion in ("failure", "cancelled", "timed_out", "action_required"):
        bad = payload(("lint", "completed", "success", "t1"), ("test (3.15)", "completed", conclusion, "t1"), ("slow", "queued", None, "t1"))
        assert su.ci_state("me/repo", "abc", fetch=fetch(bad)) == ("failed", "failed: test (3.15)")      # a failure outranks "still running"
    assert su.ci_state("me/repo", "abc", fetch=fetch({"check_runs": []})) == ("pending", "no CI check has started on it yet")
    # a re-run replaces the run it repeats
    rerun = payload(("test (3.15)", "completed", "failure", "2026-12-11T10:00:00Z"), ("test (3.15)", "completed", "success", "2026-12-11T10:20:00Z"))
    assert su.ci_state("me/repo", "abc", fetch=fetch(rerun))[0] == "passed"


def test_no_answer_from_github_is_unknown_never_passed():
    def boom(url, token):
        raise OSError("network is unreachable")
    state, why = su.ci_state("me/repo", "abc", fetch=boom)
    assert state == "unknown" and "network is unreachable" in why
    assert su.ci_state("me/repo", "abc", fetch=lambda u, t: ["not", "a", "dict"])[0] == "unknown"
    assert su.ci_state(None, "abc")[0] == "unknown" and "--repo" in su.ci_state(None, "abc")[1]


def test_the_repository_is_read_from_origin_in_any_of_its_spellings():
    for url in ("https://github.com/idarkdeveloper/share-trading", "https://github.com/idarkdeveloper/share-trading.git",
                "git@github.com:idarkdeveloper/share-trading.git", "ssh://git@github.com/idarkdeveloper/share-trading.git/",
                "https://x-access-token:abc@github.com/idarkdeveloper/share-trading\n"):
        assert su.github_slug(url) == "idarkdeveloper/share-trading", url
    assert su.github_slug("/srv/git/project.git") is None and su.github_slug("https://gitlab.com/a/b.git") is None


def test_the_api_read_sends_a_token_only_when_there_is_one(monkeypatch):
    seen = []

    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"check_runs": []}'
    monkeypatch.setattr(su.urllib.request, "urlopen", lambda req, timeout: seen.append((req.full_url, dict(req.header_items()), timeout)) or Reply())
    assert su.get_json("https://api.github.com/x") == {"check_runs": []}
    assert su.get_json("https://api.github.com/x", "secret") == {"check_runs": []}
    assert "Authorization" not in seen[0][1] and seen[1][1]["Authorization"] == "Bearer secret" and seen[0][2] == 30


def test_one_setting_is_read_from_the_environment_then_the_env_file(tmp_path, monkeypatch):
    monkeypatch.delenv(su.TOKEN_KEY, raising=False)
    assert su.env_value(tmp_path, su.TOKEN_KEY) is None                      # no .env at all
    (tmp_path / ".env").write_text('GROWW_API_KEY=never-read\n# SELF_UPDATE_GITHUB_TOKEN=commented\n SELF_UPDATE_GITHUB_TOKEN = "from-file" \nSTATE_DIR=\n',
                                   encoding="utf-8")
    assert su.env_value(tmp_path, su.TOKEN_KEY) == "from-file" and su.env_value(tmp_path, "STATE_DIR") is None
    monkeypatch.setenv(su.TOKEN_KEY, "from-env")
    assert su.env_value(tmp_path, su.TOKEN_KEY) == "from-env"


# -- when it refuses ------------------------------------------------------------------------------------------------------
def test_files_edited_on_the_server_are_never_overwritten(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    (box.server / "app.py").write_text("patched by hand on the server\n", encoding="utf-8")
    (box.server / "notes.txt").write_text("an untracked file is nobody's business\n", encoding="utf-8")
    for _ in range(2):
        out = box.up.run_once()
        assert out.result == "refused" and not out.ok and "app.py" in out.detail and "notes.txt" not in out.detail
    assert box.head() == box.first and (box.server / "app.py").read_text() == "patched by hand on the server\n" and box.restarts() == []
    (subject, body), = box.sent                                             # said once for this commit
    assert subject == f"[SERVER] cannot update to {new[:7]}" and "Nothing was changed" in body
    git(box.server, "checkout", "-q", "--", "app.py")
    assert box.up.run_once().result == "updated" and box.head() == new


def test_a_server_with_commits_of_its_own_is_left_alone(box):
    (box.server / "app.py").write_text("hotfix on the server\n", encoding="utf-8")
    git(box.server, "commit", "-q", "-am", "hotfix made on the server")
    mine = box.head()
    box.push({"other.py": "x\n"}, "second version")
    out = box.up.run_once()
    assert out.result == "refused" and "has commits that GitHub's master" in out.detail and box.head() == mine and box.restarts() == []


def test_a_server_that_is_already_ahead_of_the_branch_has_nothing_to_do(box):
    git(box.dev, "push", "-q", "origin", f"{box.first}:refs/heads/slow")
    new = box.push({"app.py": "v2\n"}, "second version")
    assert box.up.run_once().result == "updated" and box.head() == new
    out = box.updater(branch="slow").run_once()
    assert out.result == "up_to_date" and box.head() == new and len(box.sent) == 1


def test_without_the_sudo_rule_nothing_is_touched_and_the_alert_names_the_installer(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    box.sudo_ok = False
    out = box.up.run_once()
    assert out.result == "refused" and not out.ok and "sudo bash deploy/install-self-update.sh" in out.detail
    assert box.head() == box.first and box.restarts() == [] and len(box.sent) == 1
    box.sudo_ok = True
    assert box.up.run_once().result == "updated" and box.head() == new


def test_two_updates_never_run_at_once(box):
    import fcntl
    box.push({"app.py": "v2\n"}, "second version")
    box.state.mkdir(parents=True, exist_ok=True)
    with open(box.state / "self_update.lock", "w") as f:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        out = box.up.run_once()
        assert out.result == "busy" and out.ok and box.head() == box.first
    assert box.up.run_once().result == "updated"


def test_github_out_of_reach_is_an_error_and_an_alert_only_after_a_day(box):
    git(box.server, "remote", "set-url", "origin", str(box.tmp / "nowhere.git"))
    out = box.up.run_once()
    assert out.result == "fetch_failed" and not out.ok and box.sent == [] and box.head() == box.first
    box.now += timedelta(hours=23)
    box.up.run_once()
    assert box.sent == []
    box.now += timedelta(hours=2)
    box.up.run_once()
    box.now += timedelta(minutes=15)
    box.up.run_once()
    (subject, body), = box.sent                                             # one a day
    assert subject == "[SERVER] cannot reach GitHub for updates" and "keeps running the code it has" in body
    git(box.server, "remote", "set-url", "origin", str(box.origin))
    assert box.up.run_once().result == "up_to_date"
    assert "fetch_failed_since" not in json.loads((box.state / su.STATE_FILE).read_text())


# -- when the new code does not come up -------------------------------------------------------------------------------------
def test_services_that_do_not_come_up_send_the_server_back_to_the_old_commit(box):
    bad = box.push({"app.py": "v2 that crashes at start\n", "requirements.txt": "requests\npypdf\n"}, "second version")
    box.broken.add(bad)
    out = box.up.run_once()
    assert out.result == "rolled_back" and not out.ok and box.head() == box.first
    assert (box.server / "app.py").read_text() == "v1\n" and (box.server / "requirements.txt").read_text() == "requests\n"
    assert box.restarts() == [WATCH, DASH, WATCH, DASH]                     # onto the new code, then back onto the old
    assert len([c for c in box.calls if "pip" in c]) == 2                    # the new requirements, then the old ones again
    (subject, body), = box.sent
    assert subject == f"[SERVER] update to {bad[:7]} failed, back on {box.first[:7]}"
    assert f"{WATCH} is activating" in body and "its services are running" in body and "will not be tried again" in body
    assert json.loads((box.state / su.STATE_FILE).read_text())["bad"] == bad
    # the same commit is not tried again, quietly
    out = box.up.run_once()
    assert out.result == "skipped" and out.ok and len(box.restarts()) == 4 and len(box.sent) == 1
    # the next commit is
    good = box.push({"app.py": "v3\n"}, "third version, fixed")
    assert box.up.run_once().result == "updated" and box.head() == good


def test_a_service_that_keeps_restarting_counts_as_not_up(box):
    bad = box.push({"app.py": "v2\n"}, "second version")
    box.flapping.add(bad)
    out = box.up.run_once()
    assert out.result == "rolled_back" and box.head() == box.first and f"{DASH} keeps restarting" in box.sent[0][1]


def test_a_watch_that_runs_but_never_ticks_counts_as_not_up(box):
    bad = box.push({"app.py": "v2\n"}, "second version")
    box.silent.add(bad)
    out = box.up.run_once()
    assert out.result == "rolled_back" and box.head() == box.first and "has not ticked since the restart" in box.sent[0][1]


def test_if_the_old_code_does_not_come_up_either_the_alert_says_the_server_needs_a_look(box):
    bad = box.push({"app.py": "v2\n"}, "second version")
    box.broken |= {bad, box.first}
    out = box.up.run_once()
    assert out.result == "rolled_back" and box.head() == box.first
    assert "still not healthy" in box.sent[0][1] and "needs a look now" in box.sent[0][1]


def test_requirements_that_will_not_install_put_the_code_back_without_a_restart_and_are_tried_again(box):
    new = box.push({"app.py": "v2\n", "requirements.txt": "requests\nnosuchpackage\n"}, "second version")
    box.pip_ok = False
    for _ in range(2):
        out = box.up.run_once()
        assert out.result == "failed" and not out.ok and box.head() == box.first and box.restarts() == []
    (subject, body), = box.sent                                             # once for this commit
    assert subject == f"[SERVER] update to {new[:7]} failed" and "No matching distribution" in body and "were not restarted" in body
    box.pip_ok = True                                                       # PyPI is back
    assert box.up.run_once().result == "updated" and box.head() == new


def test_health_needs_forty_steady_seconds_and_no_watch_means_no_alive_file(box):
    box.enabled = {DASH}
    started = box.now
    assert box.up.healthy([DASH], started) == (True, "") and box.t == pytest.approx(40.0)
    assert not (box.state / "watch_alive.json").exists()
    assert box.up.healthy([], started) == (True, "")
    # a watch that is up needs a fresh alive file: an old one is not enough
    box.enabled = {WATCH, DASH}
    box.state.mkdir(parents=True, exist_ok=True)
    (box.state / "watch_alive.json").write_text(json.dumps({"at": (started - timedelta(minutes=5)).isoformat()}), encoding="utf-8")
    ok, why = box.up.healthy([WATCH, DASH], started)
    assert not ok and "has not ticked since the restart" in why
    # stamped in the very second of the restart: that can be the old watch's last write, so it proves nothing
    (box.state / "watch_alive.json").write_text(json.dumps({"at": started.isoformat(timespec="seconds")}), encoding="utf-8")
    assert box.up.healthy([WATCH, DASH], started + timedelta(milliseconds=400))[0] is False
    fresh = started + timedelta(seconds=1)
    (box.state / "watch_alive.json").write_text(json.dumps({"at": fresh.replace(tzinfo=None).isoformat()}), encoding="utf-8")   # no zone: read as IST
    assert box.up.healthy([WATCH, DASH], started + timedelta(milliseconds=400)) == (True, "")
    (box.state / "watch_alive.json").write_text("not json", encoding="utf-8")
    assert box.up.healthy([WATCH, DASH], started)[0] is False


# -- the pieces around it ---------------------------------------------------------------------------------------------------
def test_the_alert_is_sent_by_a_fresh_process_on_the_code_that_is_on_disk(box):
    seen = []

    def run(cmd, timeout=60.0):
        if list(cmd)[0] != "git" and "--send" in cmd:
            seen.append(list(cmd))
            return Done(0)
        return box.run(cmd, timeout)
    box.push({"app.py": "v2\n"}, "second version")
    assert box.updater(run=run, notify=None).run_once().result == "updated"
    (cmd,) = seen
    assert cmd[:4] == ["python", "-m", "trading_agent.self_update", "--send"] and cmd[4].startswith("[SERVER] updated to ") and "second version" in cmd[5]


def test_an_alert_that_cannot_be_sent_does_not_undo_a_good_update(box, capsys):
    def run(cmd, timeout=60.0):
        if list(cmd)[0] != "git" and "--send" in cmd:
            return Done(1, "", "ValueError: INVESTORS is empty")
        return box.run(cmd, timeout)
    new = box.push({"app.py": "v2\n"}, "second version")
    assert box.updater(run=run, notify=None).run_once().result == "updated" and box.head() == new
    assert "the alert could not be sent: ValueError: INVESTORS is empty" in capsys.readouterr().out


def test_status_says_what_runs_and_what_the_last_runs_did(box):
    assert "Last run: never" in box.up.status() and f"Running code: {box.first[:7]} first version (" in box.up.status()
    bad = box.push({"app.py": "v2\n"}, "second version")
    box.broken.add(bad)
    box.up.run_once()
    text = box.up.status()
    assert "first version" in text and "Last run: 11 Dec 18:00: rolled back: " in text and f"Rolled back and not tried again: {bad[:7]}" in text
    good = box.push({"app.py": "v3\n"}, "third version")
    box.up.run_once()
    assert f"Last update: 11 Dec 18:00 ({box.first[:7]} to {good[:7]})" in box.up.status()


def test_a_merge_commit_is_named_by_its_pull_request_not_by_its_branch(box):
    assert su.title_of("Merge pull request #99 from idarkdeveloper/ccr-fe90f681-zvcmsm\n\nThe server updates itself\n\nmore") == "#99 The server updates itself"
    assert su.title_of("Merge pull request #7 from a/b") == "Merge pull request #7 from a/b"        # no title below it: as it is
    assert su.title_of("Watch: say which step stalled\n\nA body line") == "Watch: say which step stalled"
    assert su.title_of("") == "" and len(su.title_of("x" * 300)) == 120
    assert su.short_time("2026-12-12T03:45:02+00:00") == "12 Dec 09:15" and su.short_time("2026-12-12T09:15:02") == "12 Dec 09:15"
    assert su.short_time("soon") == "soon"
    (box.dev / "app.py").write_text("v2\n", encoding="utf-8")
    git(box.dev, "commit", "-q", "-am", "Merge pull request #12 from me/branch\n\nPaper cards: say when they were last updated")
    git(box.dev, "push", "-q", "origin", "master")
    new = git(box.dev, "rev-parse", "HEAD")
    assert box.up.run_once(dry_run=True).facts["subject"] == "#12 Paper cards: say when they were last updated"
    assert box.up.run_once().result == "updated"
    assert box.sent[0][0] == f"[SERVER] updated to {new[:7]}: #12 Paper cards: say when they were last updated"
    assert f"Running code: {new[:7]} #12 Paper cards: say when they were last updated (" in box.up.status()


def test_main_prints_one_line_and_its_exit_code_follows_the_outcome(box, monkeypatch, capsys):
    made = {}

    class Stub:
        alerts = 0

        def __init__(self, repo, state_dir, **kw):
            self.state_dir = state_dir
            made.update(repo=repo, state_dir=state_dir, **kw)

        def now(self):
            return EVENING

        def run_once(self, **kw):
            made["run"] = kw
            return su.Outcome("refused", "files were edited", ok=False)

        def status(self):
            return "Running code: abc1234 something"
    monkeypatch.setattr(su, "Updater", Stub)
    monkeypatch.delenv("STATE_DIR", raising=False)
    assert su.main(["--now", "--no-ci", "--branch", "release", "--repo", "me/repo"]) == 1
    assert capsys.readouterr().out.strip() == "self-update: refused: files were edited"
    assert made["run"] == {"force": True, "check_ci": False, "dry_run": False} and (made["branch"], made["slug"]) == ("release", "me/repo")
    assert made["repo"] == ROOT and made["state_dir"] == ROOT / "state"     # the checkout this module is in, wherever it is started from
    assert su.main(["--status"]) == 0 and "Running code: abc1234" in capsys.readouterr().out
    sent = []
    monkeypatch.setattr(su, "send", lambda subject, body: sent.append((subject, body)) or 0)
    assert su.main(["--send", "subject", "body"]) == 0 and sent == [("subject", "body")]


def test_the_module_imports_nothing_else_from_the_package():
    """It has to start when another module of the package is broken, to be able to take the fix."""
    code = "import sys, trading_agent.self_update; print(sorted(m for m in sys.modules if m.startswith('trading_agent.')))"
    out = subprocess.run([sys.executable, "-c", code], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    assert out == "['trading_agent.self_update']"


# -- asked for from the phone -------------------------------------------------------------------------------------------------
def test_a_request_is_taken_once_and_an_old_or_broken_one_is_dropped(tmp_path):
    assert su.take_request(tmp_path, EVENING) is None                              # nothing asked
    su.write_request(tmp_path, EVENING, "Telegram")
    assert json.loads((tmp_path / su.REQUEST_FILE).read_text()) == {"at": EVENING.isoformat(timespec="seconds"), "by": "Telegram"}
    assert su.take_request(tmp_path, EVENING + timedelta(minutes=14)) == "Telegram"
    assert not (tmp_path / su.REQUEST_FILE).exists() and su.take_request(tmp_path, EVENING) is None      # acted on once
    su.write_request(tmp_path, EVENING, "Telegram")
    assert su.take_request(tmp_path, EVENING + timedelta(minutes=31)) is None      # asked too long ago: dropped, not acted on
    assert not (tmp_path / su.REQUEST_FILE).exists()
    for junk in ("not json", '{"by": "x"}', '{"at": "yesterday"}', "[]"):
        (tmp_path / su.REQUEST_FILE).write_text(junk, encoding="utf-8")
        assert su.take_request(tmp_path, EVENING) is None and not (tmp_path / su.REQUEST_FILE).exists()
    (tmp_path / su.REQUEST_FILE).write_text(json.dumps({"at": EVENING.replace(tzinfo=None).isoformat()}), encoding="utf-8")
    assert su.take_request(tmp_path, EVENING) == "someone"                         # no zone: read as IST; no name: still a request


def test_asking_for_an_update_starts_the_unit_or_leaves_it_to_the_timer_or_says_it_cannot(box):
    assert box.up.request_update("Telegram") == "started" and START in box.calls and (box.state / su.REQUEST_FILE).exists()
    assert not any(c[:4] == RESTART for c in box.calls)                            # asking never restarts anything itself
    box.start_ok = False                                                           # an install from before /update existed
    assert box.up.request_update("Telegram") == "queued" and (box.state / su.REQUEST_FILE).exists()
    box.timer_on = False
    assert box.up.request_update("Telegram") == "not_installed" and not (box.state / su.REQUEST_FILE).exists()


def test_the_unit_states_name_the_services_and_the_timer(box):
    box.timer_on = False
    assert box.up.unit_states() == {WATCH: "active", DASH: "active", "trading-agent-app-api": "inactive",
                                    "trading-agent-app-actions": "inactive", "trading-agent-app-bridge": "inactive",
                                    su.UPDATE_TIMER: "inactive"}


def test_the_phone_way_in_services_are_restarted_only_when_enabled_and_the_bridge_is_given_time_to_finish_an_approval(box):
    new = box.push({"app.py": "v2\n"}, "second version")
    timeouts: dict[str, float] = {}

    def spy(cmd, timeout=60.0):
        if list(cmd)[:4] == RESTART:
            timeouts[list(cmd)[4]] = timeout
        return box.run(cmd, timeout)
    box.up = box.updater(run=spy)
    assert box.up.run_once().result == "updated" and box.head() == new
    assert box.restarts() == [WATCH, DASH] and "trading-agent-app-bridge" not in timeouts       # not enabled: left alone
    box.enabled |= {"trading-agent-app-actions", "trading-agent-app-bridge"}
    box.push({"app.py": "v3\n"}, "third version")
    assert box.up.run_once().result == "updated"
    assert box.restarts()[-4:] == [WATCH, DASH, "trading-agent-app-actions", "trading-agent-app-bridge"]
    # an approval in flight can keep the bridge's restart waiting up to its unit's TimeoutStopSec (270 s)
    assert timeouts["trading-agent-app-bridge"] == 120 + 210 and timeouts["trading-agent-app-actions"] == 120.0
    # a raised buy timeout in .env is followed: the bridge waits buy_timeout_s + 120 for an approval, its unit allows +150
    (box.server / ".env").write_text("BUY_TIMEOUT_S=300\n", encoding="utf-8")
    box.push({"app.py": "v4\n"}, "fourth version")
    assert box.up.run_once().result == "updated"
    assert timeouts["trading-agent-app-bridge"] == 300 + 210
    (box.server / ".env").write_text("BUY_TIMEOUT_S=banana\n", encoding="utf-8")                # not a number: the default
    assert su.Updater.bridge_restart_s(box.up) == 330.0
    (box.server / ".env").write_text("BUY_TIMEOUT_S=5000\n", encoding="utf-8")                  # the setting is clamped to 900
    assert su.Updater.bridge_restart_s(box.up) == 900 + 210


def test_a_run_that_finds_a_request_updates_in_market_hours_too(box, monkeypatch, capsys):
    monkeypatch.setattr(su, "default_updater", lambda **kw: box.up)
    new = box.push({"app.py": "v2\n"}, "second version")
    box.now = datetime(2026, 12, 11, 11, 0, tzinfo=IST)                            # a Friday morning
    assert su.main([]) == 0 and "quiet" in capsys.readouterr().out and box.head() == box.first
    su.write_request(box.state, box.now, "Telegram")
    assert su.main(["--dry-run"]) == 0 and (box.state / su.REQUEST_FILE).exists()  # a dry run leaves the request alone
    assert su.main([]) == 0 and box.head() == new and not (box.state / su.REQUEST_FILE).exists()
    assert "updated" in capsys.readouterr().out and "(asked for from Telegram)" not in box.sent[-1][1]
    assert [s for s, _ in box.sent] == [f"[SERVER] updated to {new[:7]}: second version"]      # the update's own alert, no second one
    assert su.main([]) == 0 and "quiet" in capsys.readouterr().out                 # the request was used once


def test_a_run_that_was_asked_for_always_answers(box, monkeypatch, capsys):
    monkeypatch.setattr(su, "default_updater", lambda **kw: box.up)
    su.write_request(box.state, box.now, "Telegram")
    assert su.main([]) == 0
    assert "up_to_date" in capsys.readouterr().out
    (subject, body), = box.sent
    assert subject == "[SERVER] no update: up to date" and body.startswith("You asked for an update from Telegram. on ")
    assert su.main([]) == 0 and len(box.sent) == 1                                 # no request, nothing new: silence as before


def test_a_restart_asked_for_restarts_the_watch_and_the_dashboard_only_and_says_how_it_went(box, monkeypatch, capsys):
    monkeypatch.setattr(su, "default_updater", lambda **kw: box.up)
    box.enabled |= {"trading-agent-app-bridge"}
    new = box.push({"app.py": "v2\n"}, "second version")
    box.now = datetime(2026, 12, 11, 11, 0, tzinfo=IST)                            # market hours: asked for, so it does not wait
    assert box.up.request_restart("Telegram") == "started" and (box.state / su.RESTART_FILE).exists() and box.restarts() == []
    assert su.main(["--dry-run"]) == 0 and box.restarts() == []                    # a dry run leaves it alone
    assert su.main([]) == 0 and box.restarts() == [WATCH, DASH] and "restarted" in capsys.readouterr().out
    assert box.head() == box.first != new and not (box.state / su.RESTART_FILE).exists()      # no new version is taken
    assert box.sent == [("[SERVER] restarted", f"You asked for a restart from Telegram. Restarted and running: {WATCH}, {DASH}.")]
    su.main([])
    assert box.restarts() == [WATCH, DASH]                                          # used once


def test_a_restart_that_goes_wrong_or_meets_an_update_says_so(box, monkeypatch):
    monkeypatch.setattr(su, "default_updater", lambda **kw: box.up)
    box.silent.add(box.first)
    su.write_request(box.state, box.now, "Telegram", su.RESTART_FILE)
    (box.state / "watch_alive.json").unlink(missing_ok=True)
    assert su.main([]) == 1 and box.sent[-1][0] == "[SERVER] restart failed" and "has not ticked" in box.sent[-1][1]
    n = len(box.restarts())
    with box.updater()._lock() as mine:
        assert mine and box.up.restart_now("Telegram").result == "busy"
    assert box.sent[-1][0] == "[SERVER] not restarted" and len(box.restarts()) == n


def test_a_restart_and_an_update_asked_for_together_both_answer(box, monkeypatch):
    monkeypatch.setattr(su, "default_updater", lambda **kw: box.up)
    su.write_request(box.state, box.now, "Telegram", su.RESTART_FILE)
    su.write_request(box.state, box.now, "Telegram")
    assert su.main([]) == 0
    assert [subject for subject, _ in box.sent] == ["[SERVER] restarted", "[SERVER] no update: up to date"]


# -- what gets installed on the server ----------------------------------------------------------------------------------------
INSTALLER = (ROOT / "deploy" / "install-self-update.sh").read_text(encoding="utf-8")


def test_the_sudo_rule_allows_exactly_the_restarts_the_updater_asks_for():
    (rule,) = [ln for ln in INSTALLER.splitlines() if ln.startswith("agent ALL=")]
    allowed = [c.strip() for c in rule.split("NOPASSWD:")[1].split(",")]
    assert allowed == [f"{SYSTEMCTL} restart {s}" for s in SERVICES] + [" ".join(su.START_UPDATE)]
    assert su.START_UPDATE == (SYSTEMCTL, "start", "--no-block", "trading-agent-update.service")
    assert rule.startswith("agent ALL=(root) NOPASSWD: ") and "ALL" not in rule.split("NOPASSWD:")[1]
    assert "visudo -cf" in INSTALLER and INSTALLER.index("visudo -cf") < INSTALLER.index('"$rule"\n')      # checked before it goes in
    assert "-m 0440" in INSTALLER


@pytest.mark.skipif(shutil.which("visudo") is None or shutil.which("bash") is None, reason="needs visudo and bash")
def test_the_installer_parses_and_its_sudo_rule_is_valid_sudoers(tmp_path):
    subprocess.run(["bash", "-n", str(ROOT / "deploy" / "install-self-update.sh")], check=True)
    rule = tmp_path / "rule"
    rule.write_text("\n".join(ln for ln in INSTALLER.splitlines() if ln.startswith("agent ALL=")) + "\n", encoding="utf-8")
    assert subprocess.run(["visudo", "-cf", str(rule)], capture_output=True, text=True).returncode == 0


def test_the_unit_runs_the_module_as_agent_and_the_timer_fires_every_15_minutes():
    unit = (ROOT / "deploy" / "systemd" / "trading-agent-update.service").read_text(encoding="utf-8")
    timer = (ROOT / "deploy" / "systemd" / "trading-agent-update.timer").read_text(encoding="utf-8")
    assert "ExecStart=/opt/trading-agent/.venv/bin/python -m trading_agent.self_update\n" in unit
    assert "User=agent\n" in unit and "Type=oneshot\n" in unit and "WorkingDirectory=/opt/trading-agent\n" in unit
    assert "User=root" not in unit and "--now" not in unit and "--no-ci" not in unit
    assert "OnCalendar=*:0/15\n" in timer and "WantedBy=timers.target" in timer
    assert "trading-agent-update.timer" in INSTALLER and "trading-agent-update.service" in INSTALLER and "--dry-run --now" in INSTALLER
