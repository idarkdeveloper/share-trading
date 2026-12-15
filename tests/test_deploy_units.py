"""The two phone-way-in service units, read as text. systemd cannot run in the tests, so what the units do to the process (the
mount namespace, the stop behaviour) is proved on the server by the runbook's steps; here the lines that matter are pinned.
If ``systemd-analyze`` exists on the machine, both units are also passed through ``systemd-analyze verify``."""

import re
import shutil
import subprocess
import sys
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
    assert values(ACTIONS, "InaccessiblePaths") == ["/opt/trading-agent/state/app/results"]   # it never reads results/: not even visible (no "-": the folder must exist)
    assert not values(ACTIONS, "ReadOnlyPaths")


def test_the_only_writable_path_of_the_actions_unit_is_the_requests_folder():
    writable = " ".join(values(ACTIONS, "BindPaths") + values(ACTIONS, "ReadWritePaths")).split()
    assert set(writable) == {REQUESTS}
    assert not values(ACTIONS, "ReadWriteDirectories") and not values(ACTIONS, "StateDirectory")
    assert one(ACTIONS, "ProtectSystem") == "strict"
    assert one(ACTIONS, "PrivateTmp") == "true" and one(ACTIONS, "NoNewPrivileges") == "true"
    assert one(ACTIONS, "ProtectHome") == "tmpfs"


# The two phone-facing units must carry the same hardening. These are the ONLY lines that may differ, each for a stated reason.
ALLOWED_DIFFERENCES = {
    "Description", "ExecStart",                      # which program
    "Environment",                                   # APP_API_HOST against APP_ACTIONS_HOST (the same value, another name)
    "BindPaths", "ReadWritePaths",                   # only the actions unit writes, and only into requests/
    "InaccessiblePaths",                             # each hides the other's folder (requests/ from the read unit, results/ from this one)
    "RestartSec",                                    # (equal today; a restart delay is not hardening)
}


def _hardening(path: Path) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for _, k, v in lines_of(path, "Service"):
        if k not in ALLOWED_DIFFERENCES and k not in ("User", "WorkingDirectory", "Restart"):
            out.setdefault(k, []).append(v)
    return out


def test_the_two_phone_facing_units_carry_the_same_hardening_lines():
    assert _hardening(API) == _hardening(ACTIONS)
    assert len(_hardening(API)) >= 30           # and that is a real list, not two empty ones


def test_the_hardening_both_phone_facing_units_must_carry_is_pinned():
    for unit in (API, ACTIONS):
        assert one(unit, "CapabilityBoundingSet") == "" and one(unit, "AmbientCapabilities") == ""
        assert one(unit, "RestrictAddressFamilies") == "AF_INET AF_INET6"
        assert values(unit, "SystemCallFilter") == ["@system-service",
                                                    "~kill tkill tgkill rt_sigqueueinfo rt_tgsigqueueinfo pidfd_send_signal"]
        assert one(unit, "SystemCallErrorNumber") == "EPERM"
        assert one(unit, "ProtectProc") == "invisible" and one(unit, "ProcSubset") == "pid"
        assert one(unit, "IPAddressDeny") == "any"
        allowed = one(unit, "IPAddressAllow").split()
        assert allowed == ["localhost", "100.64.0.0/10", "fd7a:115c:a1e0::/48"]
        for key in ("ProtectKernelTunables", "ProtectKernelModules", "ProtectKernelLogs", "ProtectControlGroups", "ProtectClock",
                    "ProtectHostname", "PrivateDevices", "RestrictNamespaces", "RestrictRealtime", "RestrictSUIDSGID",
                    "LockPersonality", "NoNewPrivileges", "PrivateTmp"):
            assert one(unit, key) == "true", (unit.name, key)
        assert one(unit, "SystemCallArchitectures") == "native" and one(unit, "UMask") == "0077"
        assert one(unit, "MemoryMax") == "256M" and int(one(unit, "TasksMax")) <= 64 and one(unit, "LimitCORE") == "0"
        assert one(unit, "ProtectSystem") == "strict" and one(unit, "ProtectHome") == "tmpfs"


def test_the_read_unit_stays_read_only_on_state_app_and_cannot_see_the_requests_folder():
    assert not values(API, "BindPaths") and not values(API, "ReadWritePaths") and not values(API, "ReadWriteDirectories")
    assert values(API, "InaccessiblePaths") == ["/opt/trading-agent/state/app/requests"]      # no "-": it must exist
    assert "/opt/trading-agent/state/app" in " ".join(values(API, "BindReadOnlyPaths")).split()   # it reads results/ and the views


def test_the_connection_cap_stays_below_the_units_task_limit():
    from trading_agent import app_http
    for unit in (API, ACTIONS):
        assert app_http.MAX_CONNECTIONS + 8 <= int(one(unit, "TasksMax"))    # room for the main thread, the bridge-side helpers and the runtime


def _calls_that_signal(source: str) -> list[str]:
    import ast
    names = {"kill", "killpg", "raise_signal", "pthread_kill", "send_signal", "pidfd_send_signal", "abort", "Popen", "system", "spawn"}
    tree = ast.parse(source)
    return sorted({n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute) and n.attr in names}
                  | {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id in names}
                  | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names if a.name in ("subprocess", "multiprocessing")}
                  | {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module in ("subprocess", "multiprocessing")})


def test_the_phone_facing_programs_never_signal_a_process_so_the_unit_may_forbid_the_calls():
    # every module of this package that the two servers load (measured in a fresh interpreter), scanned for the calls that signal
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import trading_agent.app_api, trading_agent.app_actions\n"
            "print(' '.join(sorted(m for m in sys.modules if m.startswith('trading_agent.'))))")
    run = subprocess.run([sys.executable, "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=60, check=True)
    mine = set(run.stdout.split())
    assert {"trading_agent.app_api", "trading_agent.app_actions", "trading_agent.app_http", "trading_agent.app_auth"} <= mine
    for module in sorted(mine):
        source = (ROOT / "trading_agent" / f"{module.split('.')[1]}.py").read_text(encoding="utf-8")
        assert _calls_that_signal(source) == [], module
    assert not mine & {"trading_agent.runner", "trading_agent.cli", "trading_agent.killswitch", "trading_agent.groww"}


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


def test_the_bridge_unit_is_hardened_where_that_costs_it_nothing():
    for key, value in (("ProtectHome", "read-only"), ("PrivateDevices", "true"), ("ProtectKernelTunables", "true"),
                       ("ProtectKernelModules", "true"), ("ProtectKernelLogs", "true"), ("ProtectControlGroups", "true"),
                       ("RestrictNamespaces", "true"), ("RestrictSUIDSGID", "true"), ("LockPersonality", "true"),
                       ("UMask", "0077"), ("LimitCORE", "0"), ("MemoryMax", "1G")):
        assert one(BRIDGE, key) == value, key
    assert one(BRIDGE, "ReadWritePaths") == "/opt/trading-agent/state"    # still its only writable place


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
@pytest.mark.parametrize("unit", [API, ACTIONS, BRIDGE], ids=lambda p: p.stem)
def test_systemd_analyze_verify_finds_nothing_but_the_missing_server_venv(unit, tmp_path):
    copy = tmp_path / unit.name
    copy.write_text(unit.read_text(encoding="utf-8"), encoding="utf-8")
    run = subprocess.run(["systemd-analyze", "verify", str(copy)], capture_output=True, text=True, timeout=60)
    # systemd-analyze also loads the machine's own units and reports on those; only lines about OUR file count here
    problems = [ln for ln in (run.stdout + run.stderr).splitlines()
                if unit.name in ln and "is not executable" not in ln]
    assert problems == [], problems


@pytest.mark.skipif(shutil.which("systemd-analyze") is None, reason="systemd-analyze is not installed here")
@pytest.mark.parametrize("unit,worst", [(API, 2.5), (ACTIONS, 2.5), (BRIDGE, 4.5)], ids=lambda p: getattr(p, "stem", p))
def test_systemd_analyze_security_scores_stay_low(unit, worst, tmp_path):
    copy = tmp_path / unit.name
    copy.write_text(unit.read_text(encoding="utf-8"), encoding="utf-8")
    run = subprocess.run(["systemd-analyze", "security", "--offline=true", "--no-pager", str(copy)], capture_output=True, text=True,
                         timeout=60)
    m = re.search(r"Overall exposure level for \S+: ([0-9.]+)", run.stdout)
    if m is None:
        pytest.skip("this systemd-analyze cannot score a unit file offline")
    assert float(m.group(1)) <= worst, run.stdout[-600:]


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
    "Real orders: you approve each", "no data yet", "an approval was still in flight at exit",
    "This phone cannot approve yet. Confirm it on the server."])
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
    assert "**1.4 (OK)**" in SECTION and "**3.5 (OK)**" in SECTION and "5.6 (MEDIUM)" not in SECTION
    assert ".env-probe" in SECTION and "Read-only file system" in SECTION
    assert "http://100.101.102.103:8789" in SECTION and "https://<host>.<tailnet>.ts.net:8789" not in SECTION
    assert "chmod 700 /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results" in SECTION
    assert "those three services" not in RUNBOOK
    assert "sudo systemctl reset-failed trading-agent-app-bridge && sudo systemctl start trading-agent-app-bridge" in SECTION
    assert "can only write inside `/opt/trading-agent/state`" in SECTION and "STATE_DIR" in SECTION


def test_the_runbook_recommends_one_way_in_and_shows_the_exact_override():
    assert "sudo systemctl edit trading-agent-app-actions" in SECTION
    assert "Environment=APP_ACTIONS_HOST=100.101.102.103" in SECTION and "Environment=APP_API_HOST=100.101.102.103" in SECTION
    assert "After=tailscaled.service" in SECTION
    assert "**Do not use `tailscale serve` for ports 8788 and 8789.**" in SECTION and "looks like the same caller" in SECTION
    serve_lines = [ln for ln in SECTION.splitlines() if "tailscale serve" in ln]
    assert serve_lines and all(any(w in ln for w in ("Do not use", "no `tailscale serve`", "dashboard only")) for ln in serve_lines), serve_lines
    assert "login.tailscale.com/admin/acls" in SECTION and '"action": "accept"' in SECTION and "8788,8789" in SECTION
    # section 17 does it the same way, so the two sections agree
    s17 = RUNBOOK[RUNBOOK.index("## 17. Phone app (read-only, stage 1)"):RUNBOOK.index("## 18. Phone app: stop and approve")]
    assert "sudo systemctl edit trading-agent-app-api" in s17 and "Environment=APP_API_HOST=100.101.102.103" in s17
    assert "tailscale serve" in s17 and "Do not use" in s17


def test_the_runbook_gives_the_pairing_flow_the_checklist_and_the_table():
    assert "app-device --state-dir /opt/trading-agent/state confirm pixel" in SECTION
    assert "(NOT confirmed: cannot approve)" in SECTION and "`pair-again` gives the phone a NEW secret" in SECTION
    assert "type `clear`" in SECTION and "A phone key was added" in SECTION
    assert "### Before you switch real approvals on" in SECTION and "### What someone could do with..." in SECTION
    for needle in ("Dry run done", "The phone is confirmed", "fingerprint matched", "Access rules", "other ways to Stop"):
        assert needle in SECTION, needle
    table = SECTION[SECTION.index("### What someone could do with..."):SECTION.index("### Stop from the phone")]
    assert table.count("\n| **") == 3 and "Release a Stop" in table and "Approve an order" in table
    # every command the section names for app-device exists
    cli_text = (ROOT / "trading_agent" / "cli.py").read_text(encoding="utf-8")
    for sub in ("confirm", "pair-again", "revoke", "list", "add"):
        assert f'"{sub}"' in cli_text


def test_the_runbook_checks_the_read_service_too_and_says_what_it_could_not_verify():
    assert "trading-agent-app-api" in SECTION.split("6. **Prove the actions service is shut in.**")[1].split("7. **Pair a phone.**")[0]
    assert "Seccomp:" in SECTION and "not verified" in SECTION and "IPAddressDeny" in SECTION


def test_the_runbook_tells_the_owner_to_type_the_code_from_the_phones_screen():
    assert "Type the code shown on the PHONE's own screen. Never copy it from `app-device list`" in SECTION
    assert "the app shows no red warning" in SECTION and "This phone is already paired." in SECTION
    assert "app-device revoke pixel" in SECTION.split("This phone is already paired.")[1][:400]
    assert "from the PHONE's screen" in SECTION.split("### Before you switch real approvals on")[1].split("### What someone")[0]
    table = SECTION[SECTION.index("### What someone could do with..."):SECTION.index("### Stop from the phone")]
    assert "Get that key confirmed, as long as you type the code from the phone's own screen" in table


def test_the_plans_make_the_phone_compute_its_own_fingerprint_and_limit_cleartext():
    import re as _re
    from trading_agent import app_keys
    plans = ROOT / "docs" / "superpowers" / "plans"
    three = (plans / "2026-12-14-rebuild-3-android-look.md").read_text(encoding="utf-8")
    four = (plans / "2026-12-14-rebuild-4-android-stop-approve.md").read_text(encoding="utf-8")
    for text in (three, four):
        assert "This server registered a different key. Do not confirm. Revoke this phone on the server." in text
    assert "100.64.0.0/10" in three and "fd7a:115c:a1e0::/48" in three and "https://<host>.<tailnet>.ts.net" not in three
    der = _re.search(r"const der = '([^']+)'", three).group(1)
    fp = _re.search(r"fingerprintOf\(base64Decode\(der\)\), '([0-9a-f ]+)'", three).group(1)
    assert app_keys.fingerprint(der) == fp
    assert der in four and fp in four


def test_the_writable_bind_covers_the_stop_folder_and_the_runbook_makes_it():
    assert set(values(ACTIONS, "BindPaths") + values(ACTIONS, "ReadWritePaths")) == {REQUESTS}   # requests/ and so requests/stop
    assert "mkdir -p /opt/trading-agent/state/app/requests/stop" in SECTION
    assert "chmod 700 /opt/trading-agent/state/app /opt/trading-agent/state/app/requests /opt/trading-agent/state/app/results /opt/trading-agent/state/app/requests/stop" in SECTION
    assert "All four lines must start with `agent 700`" in SECTION


def test_the_tailscale_rules_paragraph_replaces_the_default_rule_keeps_the_laptop_and_warns_about_lockout():
    assert "Tailscale's rules only ever ALLOW" in SECTION
    assert "**Replace** the default allow-everything rule" in SECTION and '"src": ["*"], "dst": ["*:*"]' in SECTION
    assert "your own laptop can still reach this server (ssh" in SECTION
    assert '"100.101.102.103:8788,8789"' in SECTION and '"100.101.102.103:22,' in SECTION and "<this server>" not in SECTION
    assert '"src": ["100.111.112.113"]' in SECTION and "or `tag:` names, not bare device names" in SECTION
    assert "follow Tailscale's own help page if the editor refuses this example" in SECTION and "preview" in SECTION
    assert "Preview rules" in SECTION and "NOT your phone" in SECTION
    assert "can lock you out of ssh over Tailscale" in SECTION and "Keep another way in" in SECTION


def test_the_runbook_says_how_to_see_whether_the_ip_allow_list_is_enforced_and_what_a_missing_folder_looks_like():
    assert 'sudo journalctl -b | grep -i "IP firewall"' in SECTION
    assert "No output means the address allow-list is enforced" in SECTION and "the Tailscale access rules of step 4 are then the only network limit" in SECTION
    assert "status=226/NAMESPACE" in SECTION and "The folders must exist before the units start" in SECTION
    # the retry numbers quoted in the runbook are the units' own
    assert one(API, "RestartSec") == "30" == one(ACTIONS, "RestartSec") and one(API, "Restart") == "on-failure"
    assert "every 30 seconds" in SECTION and "After=tailscaled.service" in SECTION


def test_the_runbook_and_the_cli_use_the_tailnet_address_form_for_the_server():
    assert "ts.net" not in SECTION.split("### Steps")[1]
    assert SECTION.count("--server http://100.101.102.103:8789") >= 2
    assert "<ADDRESS>" in SECTION


# -- final fix wave: the comments say how the phone reaches the services ---------------------------------------------------------
def test_the_phone_units_and_env_example_say_the_default_is_loopback_and_how_to_change_it():
    example = (ROOT / ".env.example").read_text(encoding="utf-8")
    for text in (ACTIONS.read_text(encoding="utf-8"), API.read_text(encoding="utf-8"), example):
        assert "127.0.0.1" in text and "runbook section 18 step 4" in text and "never `tailscale serve`" in text
        assert "Tailscale address" in text
    assert "# APP_API_HOST=127.0.0.1" in example and "# APP_ACTIONS_HOST=127.0.0.1" in example
    assert "put Tailscale in front" not in example
    assert "put Tailscale in front" not in ACTIONS.read_text(encoding="utf-8")
