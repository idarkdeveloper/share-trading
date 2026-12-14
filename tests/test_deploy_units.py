"""The two phone-way-in service units, read as text. systemd cannot run in the tests, so what the units do to the process (the
mount namespace, the stop behaviour) is proved on the server by the runbook's steps; here the lines that matter are pinned.
If ``systemd-analyze`` exists on the machine, both units are also passed through ``systemd-analyze verify``."""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from trading_agent import app_bridge

ROOT = Path(__file__).resolve().parent.parent
UNITS = ROOT / "deploy" / "systemd"
ACTIONS, BRIDGE, API = (UNITS / f"trading-agent-app-{n}.service" for n in ("actions", "bridge", "api"))
DASHBOARD = UNITS / "trading-agent-dashboard.service"
REQUESTS = "/opt/trading-agent/state/app/requests"


def lines_of(path: Path, section: str | None = None) -> list[tuple[str, str, str]]:
    """(section, key, value) of every non-comment line, in file order; a key may repeat."""
    out, current = [], ""
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith(("#", ";")):
            continue
        if line.startswith("["):
            current = line.strip("[]")
            continue
        key, _, value = line.partition("=")
        out.append((current, key.strip(), value.strip()))
    return [t for t in out if section is None or t[0] == section]


def values(path: Path, key: str) -> list[str]:
    return [v for _, k, v in lines_of(path) if k == key]


def one(path: Path, key: str) -> str:
    (v,) = values(path, key)
    return v


# -- the actions unit ---------------------------------------------------------------------------------------------------
def test_the_actions_unit_runs_the_keyless_module_as_the_service_user():
    assert one(ACTIONS, "ExecStart") == "/opt/trading-agent/.venv/bin/python -m trading_agent.app_actions --state-dir /opt/trading-agent/state"
    assert one(ACTIONS, "User") == "agent" and one(ACTIONS, "WorkingDirectory") == "/opt/trading-agent"
    assert "APP_ACTIONS_HOST=127.0.0.1" in values(ACTIONS, "Environment")
    assert one(ACTIONS, "Restart") == "on-failure"
    assert not values(ACTIONS, "ExecReload") and not values(ACTIONS, "ExecStartPre") and not values(ACTIONS, "ExecStartPost")


def test_the_actions_unit_has_no_environment_file_and_no_path_to_the_env_file_or_the_groww_token():
    assert not values(ACTIONS, "EnvironmentFile")
    for _, key, value in lines_of(ACTIONS):
        assert re.search(r"\.env(?![A-Za-z_])", value) is None, (key, value)
        assert "groww_token" not in value and "/state/groww" not in value
    # inside the service /opt/trading-agent is an empty read-only tmpfs; only these three folders are bound back in
    assert one(ACTIONS, "TemporaryFileSystem") == "/opt/trading-agent:ro"
    bound = " ".join(values(ACTIONS, "BindReadOnlyPaths")).split()
    assert [p for p in bound if p.startswith("/opt/trading-agent")] == [
        "/opt/trading-agent/.venv", "/opt/trading-agent/trading_agent", "/opt/trading-agent/state/app"]
    assert "/opt/trading-agent" not in bound and "/opt/trading-agent/state" not in bound
    assert values(ACTIONS, "InaccessiblePaths") == ["-/opt/trading-agent/state/app/results"]   # it never reads results/: not even visible
    assert not values(ACTIONS, "ReadOnlyPaths")


def test_the_only_writable_path_of_the_actions_unit_is_the_requests_folder():
    writable = " ".join(values(ACTIONS, "BindPaths") + values(ACTIONS, "ReadWritePaths")).split()
    assert set(writable) == {REQUESTS}
    assert not values(ACTIONS, "ReadWriteDirectories") and not values(ACTIONS, "StateDirectory")
    assert one(ACTIONS, "ProtectSystem") == "strict"
    assert one(ACTIONS, "PrivateTmp") == "true" and one(ACTIONS, "NoNewPrivileges") == "true"
    assert one(ACTIONS, "ProtectHome") == "tmpfs"


def test_the_actions_unit_keeps_every_hardening_line_of_the_read_only_units_and_adds_its_own_limits():
    ours = {(k, v) for _, k, v in lines_of(ACTIONS, "Service")}
    for _, key, value in lines_of(API, "Service"):
        if key in ("ExecStart",) or "APP_API" in value:
            continue
        assert (key, value) in ours, (key, value)
    assert one(ACTIONS, "CapabilityBoundingSet") == "" and one(ACTIONS, "AmbientCapabilities") == ""
    assert one(ACTIONS, "RestrictAddressFamilies") == "AF_INET AF_INET6"
    assert one(ACTIONS, "SystemCallFilter") == "@system-service" and one(ACTIONS, "SystemCallErrorNumber") == "EPERM"
    assert one(ACTIONS, "ProtectProc") == "invisible" and one(ACTIONS, "ProcSubset") == "pid"
    assert one(ACTIONS, "IPAddressDeny") == "any"
    allowed = one(ACTIONS, "IPAddressAllow").split()
    assert allowed[:2] == ["localhost", "100.64.0.0/10"] and not [a for a in allowed if a in ("any", "0.0.0.0/0", "::/0")]
    assert int(one(ACTIONS, "TasksMax")) <= 64 and one(ACTIONS, "MemoryMax").endswith("M")


# -- the bridge unit ----------------------------------------------------------------------------------------------------
def test_the_bridge_unit_runs_the_bridge_as_the_service_user_from_the_project_folder():
    assert one(BRIDGE, "ExecStart") == "/opt/trading-agent/.venv/bin/python -m trading_agent app-bridge"
    assert one(BRIDGE, "User") == "agent" and one(BRIDGE, "WorkingDirectory") == "/opt/trading-agent"
    assert one(BRIDGE, "Restart") == "on-failure"


def test_the_bridge_unit_gives_an_approval_in_flight_the_time_the_bridge_itself_waits_and_sends_nothing_else():
    assert one(BRIDGE, "KillSignal") == "SIGTERM" and one(BRIDGE, "KillMode") == "mixed"
    assert int(one(BRIDGE, "TimeoutStopSec")) >= app_bridge.SHUTDOWN_WAIT_S + 30
    assert not values(BRIDGE, "ExecReload") and not values(BRIDGE, "ExecStop") and not values(BRIDGE, "ExecStopPost")
    assert not values(BRIDGE, "RestartForceExitStatus") and not values(BRIDGE, "SendSIGHUP")
    text = "\n".join(f"{k}={v}" for _, k, v in lines_of(BRIDGE))
    assert "SIGHUP" not in text and "SIGKILL" not in text and "kill -9" not in text
    comments = "\n".join(ln for ln in BRIDGE.read_text(encoding="utf-8").splitlines() if ln.lstrip().startswith("#"))
    assert "buy_timeout_s" in comments and "TimeoutStopSec" in comments       # the number is tied to the setting it follows


def test_the_bridge_unit_cannot_write_the_env_file_or_the_code_and_comes_straight_back_after_a_settings_exit():
    assert one(BRIDGE, "ReadOnlyPaths") == "/opt/trading-agent" and one(BRIDGE, "ReadWritePaths") == "/opt/trading-agent/state"
    assert "PYTHONDONTWRITEBYTECODE=1" in values(BRIDGE, "Environment")
    assert one(BRIDGE, "LimitNOFILE") == "65536" == one(DASHBOARD, "LimitNOFILE")
    assert one(BRIDGE, "Restart") == "on-failure" and one(BRIDGE, "RestartSec") == "2"
    assert [s for s, k, v in lines_of(BRIDGE) if k == "StartLimitIntervalSec" and v == "0"] == ["Unit"]
    assert not values(BRIDGE, "SuccessExitStatus") and not values(BRIDGE, "RestartPreventExitStatus")      # 75 must restart it
    assert str(app_bridge.EXIT_SETTINGS_CHANGED) == "75"


def test_the_actions_process_never_touches_the_results_folder():
    source = (ROOT / "trading_agent" / "app_actions.py").read_text(encoding="utf-8")
    used = set(re.findall(r"app_requests\.(\w+)", source))
    assert used <= {"KINDS", "new_request", "write_request", "count_pending", "MAX_PENDING"}, used
    assert "RESULTS_DIR" not in source and "load_result" not in source and "sweep_results" not in source


def test_the_bridge_unit_may_reach_the_outside_and_runs_under_the_kill_switch_but_listens_nowhere():
    families = one(BRIDGE, "RestrictAddressFamilies").split()
    assert {"AF_INET", "AF_INET6"} <= set(families) and not set(families) - {"AF_INET", "AF_INET6", "AF_UNIX"}
    assert not values(BRIDGE, "ListenStream") and not values(BRIDGE, "Port")
    assert "--port" not in one(BRIDGE, "ExecStart") and "--host" not in one(BRIDGE, "ExecStart")
    assert one(BRIDGE, "NoNewPrivileges") == "true"
    assert not values(BRIDGE, "ConditionPathExists") and not values(BRIDGE, "ConditionPathExistsGlob")   # nothing stops it when HALT exists
    assert not values(BRIDGE, "EnvironmentFile")                                                      # .env is read by the program, from its folder


def test_the_bridge_timeout_covers_the_default_wait_and_the_services_install_into_multi_user():
    assert app_bridge.SHUTDOWN_WAIT_S == 240.0 and one(BRIDGE, "TimeoutStopSec") == "270"
    for unit in (ACTIONS, BRIDGE):
        assert values(unit, "WantedBy") == ["multi-user.target"]


# -- systemd's own check, where it exists -------------------------------------------------------------------------------------
@pytest.mark.skipif(shutil.which("systemd-analyze") is None, reason="systemd-analyze is not installed here")
@pytest.mark.parametrize("unit", [ACTIONS, BRIDGE], ids=lambda p: p.stem)
def test_systemd_analyze_verify_finds_nothing_but_the_missing_server_venv(unit, tmp_path):
    copy = tmp_path / unit.name
    copy.write_text(unit.read_text(encoding="utf-8"), encoding="utf-8")
    run = subprocess.run(["systemd-analyze", "verify", str(copy)], capture_output=True, text=True, timeout=60)
    # systemd-analyze also loads the machine's own units and reports on those; only lines about OUR file count here
    problems = [ln for ln in (run.stdout + run.stderr).splitlines()
                if unit.name in ln and "is not executable" not in ln]
    assert problems == [], problems


# -- the runbook section that goes with them ------------------------------------------------------------------------------------
RUNBOOK = (ROOT / "docs" / "runbook.md").read_text(encoding="utf-8")
SECTION = RUNBOOK[RUNBOOK.index("## 18. Phone app: stop and approve"):RUNBOOK.index("## Install on your phone")]
SOURCES = "\n".join((ROOT / "trading_agent" / n).read_text(encoding="utf-8")
                    for n in ("app_bridge.py", "app_views.py", "app_actions.py", "app_api.py"))


def test_the_runbook_names_only_files_and_commands_that_exist():
    import re
    for path in set(re.findall(r"deploy/systemd/[\w.-]+", SECTION)):
        assert (ROOT / path).exists(), path
    for sub in set(re.findall(r"trading_agent (app-device|kill-switch|app-bridge|app-actions)\b", SECTION)):
        assert f'"{sub}"' in (ROOT / "trading_agent" / "cli.py").read_text(encoding="utf-8"), sub
    assert "TimeoutStopSec=270" in SECTION and one(BRIDGE, "TimeoutStopSec") == "270"
    assert "APP_ACTIONS_HOST" in SECTION and "tasksmax=64" in SECTION.lower().replace(" ", "")


def test_the_only_way_the_runbook_releases_a_stop_is_the_server_command():
    releases = [ln for ln in SECTION.splitlines() if "--release" in ln]
    assert len(releases) == 1 and "kill-switch --release" in releases[0] and "sudo -u agent" in releases[0]
    assert "never possible from the phone" in SECTION
    assert "kill -9" in SECTION and "Never `kill -9`" in SECTION


@pytest.mark.parametrize("sentence", [
    "Review this order again.", "This phone cannot approve yet. Pair it on the server.", "This request is too old. Try again.",
    "The server cannot take requests right now.", "Live approvals are switched off.", "The server is busy. Try again.",
    "Mode not known: could not read the engine", "The pairing time has passed", "Dry run: approvals go to practice",
    "Real orders: you approve each", "no data yet", "an approval was still in flight at exit"])
def test_every_sentence_the_runbook_quotes_is_one_the_code_really_says(sentence):
    assert sentence in SECTION and sentence in SOURCES


def test_every_place_that_restarts_services_after_an_env_change_mentions_the_bridge():
    assert RUNBOOK.count("restarts itself within about a second when it sees `.env` change") >= 4
    assert RUNBOOK.count("up to 4 1/2 minutes if an approval is in flight") >= 4
    for line in (ln for ln in RUNBOOK.splitlines() if "restart the watch and dashboard services" in ln):
        assert "trading-agent-app-bridge" in line
    assert "trading-agent-app-bridge" in SECTION.split("8. **First use")[1].split("9. **Real orders")[0]


def test_the_runbook_covers_the_installer_rerun_the_timeouts_the_scores_and_the_bridge_write_check():
    assert "sudo bash deploy/install-self-update.sh" in SECTION and "not allowed to restart" in SECTION
    assert "`BUY_TIMEOUT_S` plus 150" in SECTION and "270 at the default 120" in SECTION
    assert "1.4 (OK)" in SECTION and "5.6 (MEDIUM)" in SECTION
    assert ".env-probe" in SECTION and "Read-only file system" in SECTION
    assert "http://100.101.102.103:8789" in SECTION and "https://<host>.<tailnet>.ts.net:8789" in SECTION and "port 8788" in SECTION
    assert "chmod 700 /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results" in SECTION
    assert "those three services" not in RUNBOOK
    assert "sudo systemctl reset-failed trading-agent-app-bridge && sudo systemctl start trading-agent-app-bridge" in SECTION
    assert "can only write inside `/opt/trading-agent/state`" in SECTION and "STATE_DIR" in SECTION
