"""Personal details stay out of the documents and the helper scripts: no real server address, no Windows user name, no personal
email address. Placeholders only (`<server-ip>`, `<you>`, `you@example.com`, documentation addresses). A failure names the file and
line, never the value. The two Windows scripts read the server address from a setting on the owner's PC instead of carrying it
(tests of their text: PowerShell is not run here)."""
import ipaddress
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
ALLOWED_NETS = [ipaddress.ip_network(n) for n in (
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "0.0.0.0/32",
    "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24")]
ALLOWED_MAIL = ("example.com", "example.org", "example.invalid", "yourdomain.com", "resend.dev", "anthropic.com")
IPV4 = re.compile(r"(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w])(?!\.\d)")
USER_PATH = re.compile(r"[A-Za-z]:[\\/]+Users[\\/]+([^\\/\s\"'`<>|]+)", re.I)
MAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
SCRIPTS = ("deploy/windows/open-server-dashboard.ps1", "deploy/windows/update-server.ps1")
TEXT_SUFFIXES = {".md", ".ps1", ".sh", ".yml", ".yaml", ".service", ".timer", ".conf", ".txt", ""}


def _files() -> list[Path]:
    try:
        out = subprocess.run(["git", "ls-files", "docs", "README.md", "deploy"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        names = [n for n in out.splitlines() if n]
    except (OSError, subprocess.CalledProcessError):     # no git (an exported tree): walk the same places
        names = [str(p.relative_to(ROOT)) for top in ("docs", "deploy") for p in (ROOT / top).rglob("*") if p.is_file()] + ["README.md"]
    keep = []
    for n in names:
        p = ROOT / n
        if not p.is_file():
            continue
        if n.startswith("docs/") and p.suffix != ".md":
            continue
        if n.startswith("deploy/") and p.suffix.lower() not in TEXT_SUFFIXES:
            continue
        keep.append(p)
    return keep


def _lines():
    for p in _files():
        try:
            text = p.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for i, line in enumerate(text.splitlines(), 1):
            yield p.relative_to(ROOT).as_posix(), i, line


def _hits(kind: str) -> list[str]:
    out = []
    for name, i, line in _lines():
        if kind == "ip":
            for m in IPV4.finditer(line):
                parts = [int(x) for x in m.groups()]
                if max(parts) > 255:
                    continue
                if not any(ipaddress.ip_address(".".join(map(str, parts))) in n for n in ALLOWED_NETS):
                    out.append(f"{name}:{i}")
        elif kind == "user":
            out += [f"{name}:{i}" for m in USER_PATH.finditer(line) if m.group(1) != "<you>"]
        else:
            for m in MAIL.finditer(line):
                dom = m.group(1).lower()
                if not any(dom == a or dom.endswith("." + a) for a in ALLOWED_MAIL):
                    out.append(f"{name}:{i}")
    return out


def test_the_scan_sees_files():
    names = {p.relative_to(ROOT).as_posix() for p in _files()}
    assert "docs/runbook.md" in names and "README.md" in names and set(SCRIPTS) <= names


def test_no_public_ip_address_in_the_documents_or_deploy_files():
    assert _hits("ip") == []


def test_no_windows_user_name_in_a_path():
    assert _hits("user") == []


def test_no_personal_email_address():
    assert _hits("mail") == []


def test_the_scanner_itself_catches_what_it_is_for(tmp_path, monkeypatch):
    """Adversarial: planted examples are found, the allowed ones are not (all invented or documentation values)."""
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    bad = ["host 8.8.4.4 here", "C:\\Users\\alice\\.ssh\\k", "mail bob@gmail.com now", "ssh 52.1.2.3:22", "ip=1.1.1.1.", "C:/Users/carol/x"]
    good = ["loop 127.0.0.1", "lan 192.168.1.5 and 10.1.2.3 and 172.20.0.1", "tail 100.64.1.1", "doc 203.0.113.10:443 198.51.100.7 192.0.2.1",
            "version 999.1.1.1 is not an address", "C:\\Users\\<you>\\.ssh\\k", "you@example.com a@mail.example.org b@yourdomain.com c@resend.dev d@x.anthropic.com",
            "0.0.0.0", "1.2.3.4.5 is a version"]
    f.write_text("\n".join(bad + good) + "\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    assert set(me._hits("ip")) == {"x.md:1", "x.md:4", "x.md:5"}
    assert {h for h in me._hits("user")} == {"x.md:2", "x.md:6"}
    assert {h for h in me._hits("mail")} == {"x.md:3"}
    assert all(int(h.split(":")[1]) <= len(bad) for h in me._hits("ip") + me._hits("user") + me._hits("mail"))


# ------------------------------------------------------------------------------------------------ the two Windows scripts (D7)
@pytest.mark.parametrize("script", SCRIPTS)
def test_the_script_has_no_address_of_its_own_and_reads_one_named_setting(script):
    text = (ROOT / script).read_text(encoding="utf-8")
    for line in text.splitlines():
        for m in IPV4.finditer(line):
            ip = ipaddress.ip_address(".".join(m.groups())) if max(int(x) for x in m.groups()) <= 255 else None
            assert ip is None or ip.is_loopback or ip in ipaddress.ip_network("203.0.113.0/24"), script   # the tunnel's own 127.0.0.1 and the example
    assert "$env:TRADING_SERVER_IP" in text
    assert re.search(r'\[string\]\$Server\s*=\s*\$env:TRADING_SERVER_IP\s*,', text), "the -Server default must be the setting, nothing built in"
    assert not re.search(r'\$Server\s*=\s*"[^"$]', text)


@pytest.mark.parametrize("script", SCRIPTS)
def test_the_script_stops_with_a_plain_sentence_when_the_setting_is_missing_or_not_an_address(script):
    text = (ROOT / script).read_text(encoding="utf-8")
    assert "setx TRADING_SERVER_IP" in text and "set it once" in text.lower()
    assert "IsNullOrWhiteSpace($Server)" in text and "[System.Net.IPAddress]::TryParse" in text and "InterNetwork" in text
    assert re.search(r"\\d\{1,3\}\(\\\.\\d\{1,3\}\)\{3\}", text)            # four numbers, not "1" or "1.2"
    check = text.index("IsNullOrWhiteSpace($Server)")
    for later in ("Test-Path $Key", "Start-Process", "ssh "):
        assert text.count(later) >= 1 and text.find(later) > check or later not in text, later     # nothing runs before the address is checked
    assert "ssh " in text and text.find("ssh ") > check
    block = text[check:text.index("exit 1", check) + 6]
    assert "Write-Error" in block and "exit 1" in block


def test_the_runbook_tells_the_owner_the_one_time_step():
    text = (ROOT / "docs/runbook.md").read_text(encoding="utf-8")
    assert "setx TRADING_SERVER_IP" in text and "<server-ip>" in text
