"""The server updates itself: it takes the newest code from GitHub once CI has passed on it, restarts the services, and
goes back to the version it had if they do not come up.

A systemd timer (``deploy/systemd/trading-agent-update.timer``, every 15 minutes) runs ``python -m trading_agent.self_update``
as the ``agent`` user. One run does at most this:

1. **Waits out market hours.** On weekdays from 08:00 to 16:30 IST it does nothing (the morning email, the session, the jobs
   after the close). ``--now`` skips the wait.
2. **Looks.** ``git fetch origin master``. Nothing new: done. If the server's copy has edits or commits that GitHub does not
   have, it refuses and says so once.
3. **Waits for CI.** The new commit is taken only when every GitHub check on it has finished and passed. The repository is
   public, so this is one API read without a login (``SELF_UPDATE_GITHUB_TOKEN`` in ``.env`` if it is ever made private).
   Failed checks: one alert, and the server stays where it is.
4. **Updates.** Fast-forwards the checkout, installs the requirements when ``requirements.txt`` changed, and restarts the
   services that are enabled. ``sudo`` allows this user exactly those restarts (``deploy/install-self-update.sh``).
5. **Checks.** Each restarted service must stay up, as the same process, for 40 seconds, and the watch must write
   ``state/watch_alive.json`` again. If not: back to the old commit and its requirements, restart, one alert, and that commit
   is not tried again (the next one is).

An update can also be asked for from the phone: the Telegram bot's /update checks first, asks to confirm, then leaves a
request file and starts this unit (``request_update``). The update itself always runs here, in its own systemd unit, never
inside the watch: restarting the watch stops every process the watch started, and would stop the update half way. The bot's
/restart goes the same way with its own request file: the unit restarts the watch and the dashboard, checks that they stay up
and says how it went, without looking for a new version.

It reports through the usual alerts (Telegram or email) by starting a fresh process on whatever code is on disk at that
moment. This module itself needs only the standard library and imports nothing else from the package, so it still runs when
the rest of the package is broken. It never touches ``.env``, ``state/`` (apart from its own ``self_update.json`` and lock) or
the unit files in ``/etc``; when an update changed a unit file, the alert says which command applies it.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, time as dtime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterator, Sequence

try:
    import fcntl
except ImportError:   # Windows: no lock (the timer runs on the Linux server only)
    fcntl = None  # type: ignore[assignment]

IST = timezone(timedelta(hours=5, minutes=30), "IST")   # India has no daylight saving; no package import needed
WATCH = "trading-agent-watch"
ACTIONS, BRIDGE = "trading-agent-app-actions", "trading-agent-app-bridge"
DASHBOARD = "trading-agent-dashboard"
SERVICES = (WATCH, DASHBOARD, "trading-agent-app-api", ACTIONS, BRIDGE)   # the sudo rule lists exactly these (see the install script)
RESTARTABLE = (WATCH, DASHBOARD)   # what /restart restarts; the phone services are left alone (the bridge may be finishing an approval)
RESTART_S = 120.0        # how long one restart may take
BRIDGE_EXTRA_S = 210.0   # the bridge finishes an approval in flight before it stops: BUY_TIMEOUT_S + 120 of waiting, a unit
                         # allowance of 30 more (TimeoutStopSec = BUY_TIMEOUT_S + 150) and 60 of margin: 330 s at the default 120
SYSTEMCTL = "/usr/bin/systemctl"
QUIET_FROM, QUIET_TO = dtime(8, 0), dtime(16, 30)   # weekdays, IST: no update in this stretch
STABLE_S = 40.0          # a restarted service must stay up, as the same process, this long (a crash loop restarts every 30 s)
HEALTH_S = 90.0          # ... within this long after the restart
POLL_S = 5.0
CI_SLOW_S = 2 * 3600.0   # checks still not passed after this: one alert
FETCH_SLOW_S = 24 * 3600.0
OK_CONCLUSIONS = frozenset({"success", "neutral", "skipped"})
STATE_FILE = "self_update.json"
REQUEST_FILE = "self_update.request"   # "update now", left by the Telegram bot; the next run takes it and skips the wait
RESTART_FILE = "self_restart.request"   # "restart the watch and the dashboard", left the same way; no update is looked for
REQUEST_TTL_S = 1800.0                 # an older request is dropped: nobody should be surprised by an update asked for hours ago
UPDATE_UNIT = "trading-agent-update.service"
UPDATE_TIMER = "trading-agent-update.timer"
START_UPDATE = (SYSTEMCTL, "start", "--no-block", UPDATE_UNIT)   # the sudo rule allows exactly this, and the restarts below
TOKEN_KEY = "SELF_UPDATE_GITHUB_TOKEN"
INSTALLER = "deploy/install-self-update.sh"


@dataclass
class Done:
    """What a command answered."""
    code: int
    out: str = ""
    err: str = ""

    @property
    def ok(self) -> bool:
        return self.code == 0


@dataclass
class Outcome:
    result: str
    detail: str
    ok: bool = True   # False: the timer's unit shows as failed
    facts: dict[str, Any] = field(default_factory=dict)   # for a dry run that would update: old, new, subject, files, services, requirements


Runner = Callable[..., Done]


def command_runner(repo: Path) -> Runner:
    def run(cmd: Sequence[str], timeout: float = 60.0) -> Done:
        try:
            p = subprocess.run(list(cmd), cwd=repo, capture_output=True, text=True, timeout=timeout,
                               env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})   # git never waits for a password
            return Done(p.returncode, p.stdout.strip(), p.stderr.strip())
        except subprocess.TimeoutExpired:
            return Done(124, "", f"timed out after {timeout:.0f} s")
        except OSError as e:
            return Done(127, "", str(e))
    return run


def unit_notes(changed: Sequence[str]) -> list[str]:
    """What to tell the owner when an update changed files that live in /etc (they are never applied automatically)."""
    units = [c for c in changed if c.startswith("deploy/systemd/")]
    own = [u for u in units if "trading-agent-update" in u] + [c for c in changed if c == INSTALLER]
    phone = [u for u in units if "app-api" in u or "app-actions" in u]
    bridge = [u for u in units if "app-bridge" in u]
    plain = [u for u in units if u not in own and u not in phone and u not in bridge]
    notes = []
    if plain:
        names = " ".join(Path(u).stem for u in plain if u.endswith(".service"))
        notes.append("This update changed unit files that are not applied automatically. In /opt/trading-agent on the server: "
                     f"sudo cp {' '.join(plain)} /etc/systemd/system/ && sudo systemctl daemon-reload"
                     + (f" && sudo systemctl restart {names}" if names else ""))
    if own:
        notes.append(f"The self-update's own files changed. To apply them, on the server: sudo bash {INSTALLER}")
    if phone:
        notes.append("A phone service's unit file changed too. The installed one carries your own APP_API_HOST or APP_ACTIONS_HOST "
                     f"line, so compare the two by hand rather than copying it over: {' '.join(phone)}")
    if bridge:
        notes.append("The phone bridge's unit file changed. In /opt/trading-agent on the server: sudo cp "
                     f"{' '.join(bridge)} /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl restart "
                     "trading-agent-app-bridge. The restart can take up to 5 minutes if an approval is in flight: wait for it, "
                     "never kill -9 the bridge.")
    return notes


def write_request(state_dir: Path, now: datetime, by: str, name: str = REQUEST_FILE) -> None:
    """Leave an "update now" (or, in ``RESTART_FILE``, a "restart") request for the next run of the update unit."""
    state_dir.mkdir(parents=True, exist_ok=True)
    tmp = state_dir / f"{name}.{os.getpid()}.tmp"
    tmp.write_text(json.dumps({"at": now.isoformat(timespec="seconds"), "by": by}), encoding="utf-8")
    os.replace(tmp, state_dir / name)


def take_request(state_dir: Path, now: datetime, name: str = REQUEST_FILE) -> str | None:
    """Who asked for an update now (or a restart), or None. The request is removed whatever it says, so it is acted on once; one older
    than REQUEST_TTL_S (or unreadable) is dropped without acting."""
    path = state_dir / name
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        path.unlink()
    except OSError:
        return None   # it could not be removed, so it would be acted on at every run: better not at all
    try:
        d = json.loads(text)
        at = datetime.fromisoformat(str(d["at"]))
        if at.tzinfo is None:
            at = at.replace(tzinfo=IST)
        age = (now - at).total_seconds()
    except (ValueError, KeyError, TypeError):
        return None
    return str(d.get("by") or "someone") if -300 <= age <= REQUEST_TTL_S else None


def title_of(message: str) -> str:
    """One line that says what a commit is. GitHub's merge commit has "Merge pull request #12 from owner/branch" as its
    subject and the pull request's title below it: that reads "#12 the title"."""
    lines = [ln.strip() for ln in message.splitlines() if ln.strip()]
    if not lines:
        return ""
    m = re.match(r"Merge pull request #(\d+) ", lines[0])
    return (f"#{m[1]} {lines[1]}" if m and len(lines) > 1 else lines[0])[:120]


def short_time(iso: Any) -> str:
    """'2026-12-12T09:15:02+05:30' -> '12 Dec 09:15' (IST); anything unreadable as it is."""
    try:
        at = datetime.fromisoformat(str(iso))
    except ValueError:
        return str(iso)
    return (at if at.tzinfo else at.replace(tzinfo=IST)).astimezone(IST).strftime("%d %b %H:%M")


def quiet_hours(now: datetime) -> bool:
    """True on a weekday between 08:00 and 16:30 IST. An NSE holiday counts as a weekday: the update just waits for 16:30."""
    local = now.astimezone(IST)
    return local.weekday() < 5 and QUIET_FROM <= local.time() < QUIET_TO


def github_slug(url: str) -> str | None:
    """'owner/name' from a GitHub remote address (https or ssh, with or without .git), else None."""
    m = re.search(r"github\.com[:/]+([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", url.strip())
    return f"{m[1]}/{m[2]}" if m else None


def env_value(repo: Path, key: str) -> str | None:
    """One setting: the process environment first, then the checkout's .env. No other key is read."""
    if os.environ.get(key):
        return os.environ[key]
    try:
        text = (repo / ".env").read_text(encoding="utf-8-sig", errors="replace")
    except OSError:
        return None
    for raw in text.splitlines():
        k, sep, v = raw.strip().partition("=")
        if sep and k.strip() == key:
            return v.strip().strip('"').strip("'") or None
    return None


def get_json(url: str, token: str | None = None) -> Any:
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "trading-agent-self-update"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:   # always an https://api.github.com address
        return json.loads(r.read().decode("utf-8"))


def ci_state(slug: str | None, sha: str, *, fetch: Callable[[str, str | None], Any] = get_json,
             token: str | None = None) -> tuple[str, str]:
    """("passed" | "pending" | "failed" | "unknown", why) for the GitHub checks on one commit. Passed means at least one
    check exists and every check has finished with success (or was skipped). A re-run replaces the run it repeats."""
    if not slug:
        return "unknown", "origin is not a GitHub address; pass --repo OWNER/NAME, or --no-ci to skip the check"
    try:
        data = fetch(f"https://api.github.com/repos/{slug}/commits/{sha}/check-runs?per_page=100", token)
        runs = list(data.get("check_runs") or [])
    except Exception as e:  # noqa: BLE001 - whatever stops the read: no confirmation, so no update
        return "unknown", f"could not read the CI results from GitHub ({type(e).__name__}: {e})"
    if not runs:
        return "pending", "no CI check has started on it yet"
    latest: dict[str, dict[str, Any]] = {}
    for r in sorted(runs, key=lambda r: str(r.get("started_at") or "")):
        latest[str(r.get("name"))] = r
    failed = sorted(n for n, r in latest.items() if r.get("status") == "completed" and r.get("conclusion") not in OK_CONCLUSIONS)
    running = sorted(n for n, r in latest.items() if r.get("status") != "completed")
    if failed:
        return "failed", "failed: " + ", ".join(failed)
    if running:
        return "pending", "still running: " + ", ".join(running)
    return "passed", f"{len(latest)} check{'s' if len(latest) != 1 else ''} passed"


class Updater:
    """One checkout and its services. Everything that touches the outside (commands, GitHub, alerts, the clock) is passed
    in, so the tests run it against real git repositories with stand-in services."""

    def __init__(self, repo: Path, state_dir: Path, *, branch: str = "master", run: Runner | None = None,
                 now: Callable[[], datetime] | None = None, clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep, ci: Callable[[str], tuple[str, str]] | None = None,
                 notify: Callable[[str, str], None] | None = None, slug: str | None = None, python: str = sys.executable):
        self.repo, self.state_dir, self.branch = Path(repo), Path(state_dir), branch
        self.run = run or command_runner(self.repo)
        self.now = now or (lambda: datetime.now(IST))
        self.clock, self.sleep, self.python = clock, sleep, python
        self._slug = slug
        self._ci = ci
        self._notify = notify
        self._silent = False   # a dry run changes nothing and sends nothing
        self.alerts = 0        # alerts this object has sent (a run asked for from the phone always answers)

    # -- plumbing ---------------------------------------------------------------------------------------------------
    def git(self, *args: str, timeout: float = 60.0) -> Done:
        return self.run(["git", *args], timeout)

    def title(self, sha: str) -> str:
        return title_of(self.git("log", "-1", "--format=%B", sha).out)

    def ci(self, sha: str) -> tuple[str, str]:
        if self._ci is not None:
            return self._ci(sha)
        slug = self._slug or github_slug(self.git("remote", "get-url", "origin").out)
        return ci_state(slug, sha, token=env_value(self.repo, TOKEN_KEY))

    def notify(self, subject: str, body: str) -> None:
        if self._silent:
            return
        self.alerts += 1
        if self._notify is not None:
            self._notify(subject, body)
            return
        # a fresh process, so the alert is sent by the code that is on disk now (the new one, or the old one after a roll back)
        d = self.run([self.python, "-m", "trading_agent.self_update", "--send", subject, body], 120.0)
        if not d.ok:
            print(f"self-update: the alert could not be sent: {(d.err or d.out)[-300:]}")

    def load_state(self) -> dict[str, Any]:
        try:
            d = json.loads((self.state_dir / STATE_FILE).read_text(encoding="utf-8"))
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def save_state(self, st: dict[str, Any]) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.state_dir / f"{STATE_FILE}.{os.getpid()}.tmp"
        tmp.write_text(json.dumps(st, indent=2), encoding="utf-8")
        os.replace(tmp, self.state_dir / STATE_FILE)

    @contextlib.contextmanager
    def _lock(self) -> Iterator[bool]:
        """One update at a time (the timer and a run by hand). Yields False when another one holds it."""
        if fcntl is None:
            yield True
            return
        self.state_dir.mkdir(parents=True, exist_ok=True)
        with open(self.state_dir / "self_update.lock", "w") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                yield False
                return
            yield True

    def _alert_once(self, st: dict[str, Any], key: str, subject: str, body: str) -> None:
        sent = st.setdefault("alerted", {})
        if key in sent:
            return
        sent[key] = self.now().isoformat(timespec="seconds")
        for old in list(sent)[:-30]:
            del sent[old]
        self.notify(subject, body)

    # -- services ---------------------------------------------------------------------------------------------------
    def services(self) -> list[str]:
        """The services to restart: those of ours that are enabled or running on this machine."""
        out = []
        for s in SERVICES:
            if (self.run(["systemctl", "is-enabled", s], 20.0).out.strip() in ("enabled", "enabled-runtime")
                    or self.run(["systemctl", "is-active", s], 20.0).out.strip() == "active"):
                out.append(s)
        return out

    def bridge_restart_s(self) -> float:
        """How long the bridge's restart may take: the buy timeout setting (as the bridge reads it: a number from 10 to 900,
        120 when absent or not a number) plus ``BRIDGE_EXTRA_S``."""
        try:
            buy = min(900.0, max(10.0, float(env_value(self.repo, "BUY_TIMEOUT_S") or 120)))
        except ValueError:
            buy = 120.0
        return int(buy) + BRIDGE_EXTRA_S

    def restart(self, services: Sequence[str]) -> str:
        """Restart each service; "" or what went wrong."""
        for s in services:
            d = self.run(["sudo", "-n", SYSTEMCTL, "restart", s], self.bridge_restart_s() if s == BRIDGE else RESTART_S)
            if not d.ok:
                return f"could not restart {s}: {(d.err or d.out)[:200]}"
        return ""

    def _alive(self, since: datetime) -> dict[str, Any] | None:
        """The watch's alive file if a watch started after ``since`` wrote it. Its time is in whole seconds, so it must be at
        least the next whole second after ``since``: the old watch can have written in the very second it was stopped."""
        try:
            d = json.loads((self.state_dir / "watch_alive.json").read_text(encoding="utf-8"))
            at = datetime.fromisoformat(str(d["at"]))
        except (OSError, ValueError, KeyError, TypeError):
            return None
        if at.tzinfo is None:
            at = at.replace(tzinfo=IST)
        return d if at >= since.replace(microsecond=0) + timedelta(seconds=1) else None

    def healthy(self, services: Sequence[str], since: datetime) -> tuple[bool, str]:
        """(True, "") once every service has been active as one unchanged process for STABLE_S and the watch has ticked since
        ``since``; (False, why) if that has not happened HEALTH_S after the call."""
        if not services:
            return True, ""
        deadline = self.clock() + HEALTH_S
        pids: dict[str, str] = {}
        stable_from: float | None = None
        why = "the services were not checked"
        while True:
            problem = ""
            for s in services:
                state = self.run(["systemctl", "is-active", s], 20.0).out.strip() or "unknown"
                pid = self.run(["systemctl", "show", "-p", "MainPID", "--value", s], 20.0).out.strip()
                if state != "active" or pid in ("", "0"):
                    pids.pop(s, None)
                    problem = problem or f"{s} is {state}"
                elif pids.get(s, pid) != pid:
                    pids[s] = pid
                    problem = problem or f"{s} keeps restarting"
                else:
                    pids[s] = pid
            if problem:
                stable_from, why = None, problem
            else:
                stable_from = self.clock() if stable_from is None else stable_from
                if self.clock() - stable_from >= STABLE_S:
                    if WATCH not in services or self._alive(since) is not None:
                        return True, ""
                    why = "the watch has not ticked since the restart (state/watch_alive.json is old)"
            if self.clock() >= deadline:
                return False, why
            self.sleep(POLL_S)

    # -- one run ----------------------------------------------------------------------------------------------------
    def run_once(self, *, force: bool = False, check_ci: bool = True, dry_run: bool = False) -> Outcome:
        now = self.now()
        if not force and quiet_hours(now):
            return Outcome("quiet", "market hours (weekdays 08:00 to 16:30 IST): the update waits; --now updates anyway")
        with self._lock() as mine:
            if not mine:
                return Outcome("busy", "another update is running")
            st = self.load_state()
            self._silent = dry_run
            out = self._update(st, now, check_ci, dry_run)
            if not dry_run:
                st["last"] = {"at": now.isoformat(timespec="seconds"), "result": out.result, "detail": out.detail}
                self.save_state(st)
            return out

    def _update(self, st: dict[str, Any], now: datetime, check_ci: bool, dry_run: bool) -> Outcome:
        head = self.git("rev-parse", "HEAD")
        if not head.ok:
            return Outcome("failed", f"{self.repo} is not a git checkout: {head.err[:200]}", ok=False)
        old = head.out
        fetched = self.git("fetch", "--quiet", "origin", self.branch, timeout=180.0)
        if not fetched.ok:
            return self._fetch_failed(st, now, fetched.err or fetched.out)
        st.pop("fetch_failed_since", None)
        new = self.git("rev-parse", "FETCH_HEAD").out
        if not new:
            return Outcome("failed", "git fetch gave no commit", ok=False)
        if new == old or self.git("merge-base", "--is-ancestor", new, old).ok:
            st.pop("waiting", None)
            return Outcome("up_to_date", f"on {old[:7]}, nothing newer on GitHub's {self.branch}")
        if not self.git("merge-base", "--is-ancestor", old, new).ok:
            return self._refuse(st, new, f"The server's copy (at {old[:7]}) has commits that GitHub's {self.branch} (at {new[:7]}) "
                                         "does not have, so it cannot simply move forward.")
        edited = [ln.split(maxsplit=1)[-1] for ln in self.git("status", "--porcelain", "--untracked-files=no").out.splitlines()
                  if ln.strip()]
        if edited:
            return self._refuse(st, new, "Files were edited on the server and not committed: " + ", ".join(edited[:6])
                                + (f" and {len(edited) - 6} more" if len(edited) > 6 else "") + ". An update would overwrite them.")
        if st.get("bad") == new:
            return Outcome("skipped", f"{new[:7]} was tried and rolled back; waiting for a newer commit")
        if check_ci:
            state, why = self.ci(new)
            if state != "passed":
                return self._not_passed(st, now, old, new, state, why)
        st.pop("waiting", None)
        changed = self.git("diff", "--name-only", old, new).out.splitlines()
        services = self.services()
        barred = [s for s in services if not self.run(["sudo", "-n", "-l", SYSTEMCTL, "restart", s], 20.0).ok]
        if barred:
            return self._refuse(st, new, "This user is not allowed to restart " + ", ".join(barred)
                                + ". Install the rule once on the server: sudo bash deploy/install-self-update.sh")
        if dry_run:
            facts = {"old": old, "new": new, "subject": self.title(new), "files": len(changed),
                     "services": services, "requirements": "requirements.txt" in changed}
            return Outcome("would_update", f"{old[:7]} -> {new[:7]} ({len(changed)} file{'s' if len(changed) != 1 else ''} changed"
                                           + ("; requirements would be installed" if "requirements.txt" in changed else "")
                                           + "); would restart " + (", ".join(services) or "nothing (no service found here)"), facts=facts)
        return self._apply(st, now, old, new, changed, services)

    def _apply(self, st: dict[str, Any], now: datetime, old: str, new: str, changed: list[str], services: list[str]) -> Outcome:
        reqs = "requirements.txt" in changed
        subject_line = self.title(new)
        moved = self.git("merge", "--ff-only", "--quiet", new, timeout=120.0)
        if not moved.ok:   # git changes nothing when a fast-forward is refused
            why = f"Git could not move the server's copy to {new[:7]}: {(moved.err or moved.out)[:300]}"
            self._alert_once(st, f"failed:{new}", f"[SERVER] update to {new[:7]} failed", why + f"\nNothing was changed; still on {old[:7]}.")
            return Outcome("failed", why, ok=False)
        pip = [self.python, "-m", "pip", "install", "-q", "-r", "requirements.txt"]
        if reqs:
            installed = self.run(pip, 900.0)
            if not installed.ok:
                back = self.git("reset", "--hard", "--quiet", old)
                self.run(pip, 900.0)   # the old requirements again: a half-finished install may have changed packages
                why = (f"The requirements of {new[:7]} would not install: {(installed.err or installed.out)[-300:]}\n"
                       + (f"The code is back on {old[:7]}." if back.ok else f"AND the code could not be put back ({back.err[:200]}).")
                       + " The services were not restarted, so they still run what they ran before. The timer tries again"
                         " every 15 minutes and says nothing more about this commit unless it succeeds.")
                self._alert_once(st, f"pip:{new}", f"[SERVER] update to {new[:7]} failed", why)
                return Outcome("failed", why, ok=False)
        problem = self.restart(services)
        started = self.now()   # taken once the restarts have returned: the old processes are gone by now
        if not problem:
            fine, problem = self.healthy(services, started)
        else:
            fine = False
        if fine:
            count = self.git("rev-list", "--count", f"{old}..{new}").out or "?"
            lines = [f"The server now runs {new[:7]}: {subject_line}",
                     f"{count} commit{'s' if count != '1' else ''} since {old[:7]}."
                     + (" New requirements were installed." if reqs else "")
                     + (" Restarted: " + ", ".join(services) + "." if services else " No service was found here to restart.")]
            lines += unit_notes(changed)
            alive = self._alive(started) or {}
            if alive.get("last_error"):
                lines.append(f"The watch's first check after the restart reported: {alive['last_error']}")
            st.update({"current": new, "previous": old, "updated_at": now.isoformat(timespec="seconds")})
            self.notify(f"[SERVER] updated to {new[:7]}: {subject_line[:70]}", "\n".join(lines))
            return Outcome("updated", f"{old[:7]} -> {new[:7]}: {subject_line}")
        # the services did not come up on the new code: put the old one back
        back = self.git("reset", "--hard", "--quiet", old)
        if reqs:
            self.run(pip, 900.0)
        problem2 = self.restart(services)
        started = self.now()
        if not problem2:
            fine2, problem2 = self.healthy(services, started)
        else:
            fine2 = False
        st["bad"] = new
        lines = [f"The services did not come up on {new[:7]} ({subject_line}): {problem}."]
        if not back.ok:
            lines.append(f"The code could NOT be put back to {old[:7]} ({back.err[:200]}). The server needs a look now.")
        elif fine2:
            lines.append(f"The server is back on {old[:7]} and its services are running. {new[:7]} will not be tried again; "
                         "the next commit will.")
        else:
            lines.append(f"The code is back on {old[:7]}, but the services are still not healthy: {problem2}. The server needs a look now.")
        self.notify(f"[SERVER] update to {new[:7]} failed, back on {old[:7]}", "\n".join(lines))
        return Outcome("rolled_back", lines[0] + " " + lines[1], ok=False)

    # -- the ways it does not update --------------------------------------------------------------------------------
    def _refuse(self, st: dict[str, Any], new: str, why: str) -> Outcome:
        self._alert_once(st, f"refused:{new}", f"[SERVER] cannot update to {new[:7]}",
                         why + "\nNothing was changed. This is said once for this commit; the timer keeps trying quietly.")
        return Outcome("refused", why, ok=False)

    def _not_passed(self, st: dict[str, Any], now: datetime, old: str, new: str, state: str, why: str) -> Outcome:
        if state == "failed":
            self._alert_once(st, f"ci_failed:{new}", f"[SERVER] not updated: CI failed on {new[:7]}",
                             f"The checks on {new[:7]} did not pass ({why}). The server stays on {old[:7]} until a commit passes.")
            return Outcome("ci_failed", f"{new[:7]}: {why}; staying on {old[:7]}")
        waiting = st.get("waiting") or {}
        if waiting.get("sha") != new:
            waiting = st["waiting"] = {"sha": new, "since": now.isoformat(timespec="seconds")}
        try:
            since = datetime.fromisoformat(str(waiting["since"]))
        except ValueError:
            since = now
        if (now - since).total_seconds() > CI_SLOW_S:
            self._alert_once(st, f"ci_slow:{new}", f"[SERVER] update to {new[:7]} is still waiting",
                             f"More than {CI_SLOW_S / 3600:.0f} hours after {new[:7]} reached GitHub its checks have not passed: {why}. "
                             f"The server stays on {old[:7]} meanwhile.")
        return Outcome("waiting_ci", f"{new[:7]}: {why}")

    def _fetch_failed(self, st: dict[str, Any], now: datetime, err: str) -> Outcome:
        since_text = st.setdefault("fetch_failed_since", now.isoformat(timespec="seconds"))
        try:
            since = datetime.fromisoformat(str(since_text))
        except ValueError:
            since = now
        if (now - since).total_seconds() > FETCH_SLOW_S:
            self._alert_once(st, f"fetch:{now.astimezone(IST).date().isoformat()}", "[SERVER] cannot reach GitHub for updates",
                             f"git fetch has failed since {since_text}: {err[:300]}\nThe server keeps running the code it has.")
        return Outcome("fetch_failed", f"git fetch failed: {err[:200]}", ok=False)

    def request_update(self, by: str) -> str:
        """Ask for an update now, from outside the update unit (the Telegram bot, which runs inside the watch and so must
        not run the update itself). Leaves the request and starts the unit. "started": it runs now. "queued": this
        install cannot start the unit, but its timer is on and takes the request within 15 minutes. "not_installed":
        neither, so the request is withdrawn."""
        return self._request(by, REQUEST_FILE)

    def request_restart(self, by: str) -> str:
        """Ask for a restart of the watch and the dashboard, the same way and with the same answers as ``request_update``."""
        return self._request(by, RESTART_FILE)

    def _request(self, by: str, name: str) -> str:
        write_request(self.state_dir, self.now(), by, name)
        if self.run(["sudo", "-n", *START_UPDATE], 30.0).ok:
            return "started"
        if self.run(["systemctl", "is-active", UPDATE_TIMER], 20.0).out.strip() == "active":
            return "queued"
        with contextlib.suppress(OSError):
            (self.state_dir / name).unlink()
        return "not_installed"

    def restart_now(self, by: str) -> Outcome:
        """Restart the watch and the dashboard (those that are enabled), check that they stay up, and always say how it went.
        Changes no code and no setting."""
        with self._lock() as mine:
            if not mine:
                out = Outcome("busy", "An update was running, so nothing was restarted. Wait for its message, then ask again if needed.")
            else:
                services = [s for s in self.services() if s in RESTARTABLE]
                problem = "" if services else "no service was found here to restart"
                problem = problem or self.restart(services)
                if not problem:
                    problem = self.healthy(services, self.now())[1]
                out = (Outcome("restart_failed", f"The restart did not go well: {problem}. The server needs a look now.", ok=False) if problem
                       else Outcome("restarted", "Restarted and running: " + ", ".join(services) + "."))
        self.notify({"busy": "[SERVER] not restarted", "restarted": "[SERVER] restarted"}.get(out.result, "[SERVER] restart failed"),
                    f"You asked for a restart from {by}. {out.detail}")
        return out

    def unit_states(self) -> dict[str, str]:
        """{unit: what systemd says of it} for the agent's services and the update timer ("unknown" without systemd)."""
        return {u: self.run(["systemctl", "is-active", u], 20.0).out.strip() or "unknown" for u in (*SERVICES, UPDATE_TIMER)}

    def status(self) -> str:
        st = self.load_state()
        head = self.git("log", "-1", "--format=%h", "HEAD").out
        made = self.git("log", "-1", "--format=%cI", "HEAD").out
        last = st.get("last") or {}
        lines = [f"Running code: {head} {self.title('HEAD')} ({short_time(made)})" if head else "Running code: unknown",
                 (f"Last run: {short_time(last['at'])}: {str(last.get('result', '')).replace('_', ' ')}: {last.get('detail', '')}"
                  if last.get("at") else "Last run: never")]
        if st.get("updated_at"):
            lines.append(f"Last update: {short_time(st['updated_at'])} ({str(st.get('previous'))[:7]} to {str(st.get('current'))[:7]})")
        if st.get("bad"):
            lines.append(f"Rolled back and not tried again: {str(st['bad'])[:7]}")
        if st.get("waiting"):
            lines.append(f"Waiting for CI on {str(st['waiting'].get('sha'))[:7]} since {short_time(st['waiting'].get('since'))}")
        return "\n".join(lines)


def send(subject: str, body: str) -> int:
    """Send one alert with the package as it is on disk now (the only place this module imports the rest of it)."""
    from .config import load_settings
    from .runner import make_notifier
    make_notifier(load_settings()).send(subject, body)
    return 0


def default_updater(state_dir: Path | None = None, *, branch: str = "master", slug: str | None = None) -> Updater:
    """The updater for the checkout this module is in (wherever it is started from) and that checkout's state folder."""
    repo = Path(__file__).resolve().parent.parent
    sd = Path(state_dir) if state_dir is not None else Path(env_value(repo, "STATE_DIR") or "state")
    return Updater(repo, sd if sd.is_absolute() else repo / sd, branch=branch, slug=slug)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m trading_agent.self_update",
                                description="Update this checkout from GitHub when CI has passed, restart the services, roll back if they fail.")
    p.add_argument("--branch", default="master", help="the branch to follow (default: master)")
    p.add_argument("--now", action="store_true", help="do not wait for the end of market hours")
    p.add_argument("--no-ci", action="store_true", help="do not ask GitHub whether the checks passed")
    p.add_argument("--dry-run", action="store_true", help="say what an update would do and change nothing")
    p.add_argument("--repo", metavar="OWNER/NAME", help="the GitHub repository, if origin does not say")
    p.add_argument("--status", action="store_true", help="show what is running and what the last runs did")
    p.add_argument("--send", nargs=2, metavar=("SUBJECT", "BODY"), help=argparse.SUPPRESS)
    a = p.parse_args(argv)
    if a.send:
        return send(a.send[0], a.send[1])
    up = default_updater(branch=a.branch, slug=a.repo)
    if a.status:
        print(up.status())
        return 0
    asked_by = None if a.dry_run else take_request(up.state_dir, up.now())
    restart_by = None if a.dry_run else take_request(up.state_dir, up.now(), RESTART_FILE)
    if restart_by:
        done = up.restart_now(restart_by)
        print(f"self-update: {done.result}: {done.detail} (asked for from {restart_by})")
        if not asked_by:
            return 0 if done.ok else 1
        up.alerts = 0   # the update asked for as well still gives its own answer
    out = up.run_once(force=a.now or bool(asked_by), check_ci=not a.no_ci, dry_run=a.dry_run)
    print(f"self-update: {out.result}: {out.detail}" + (f" (asked for from {asked_by})" if asked_by else ""))
    if asked_by and not up.alerts:   # whoever asked hears the outcome, also when there was nothing to do
        up.notify(f"[SERVER] no update: {out.result.replace('_', ' ')}", f"You asked for an update from {asked_by}. {out.detail}")
    return 0 if out.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
