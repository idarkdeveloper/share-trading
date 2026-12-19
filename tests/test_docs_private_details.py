"""Personal details stay out of the documents, the helper scripts, the tests and the tools: no real server address, no user name in a
path, no personal email address. Placeholders only (`<server-ip>`, `<you>`, `you@example.com`, documentation addresses). A failure
names the file and line, never the value (the few values that are allowed are listed below, each with its reason). The two Windows scripts read the server address from a setting on the owner's PC instead of carrying it
(tests of their text: PowerShell is not run here)."""
import ipaddress
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
# Only loopback, the unspecified address and the three documentation ranges are allowed everywhere. Private, LAN and carrier-range
# (100.64.0.0/10) values are NOT allowed as a range: each invented value that is really written somewhere is listed below by its exact
# value, with a reason, so a real-looking one added later fails.
ALLOWED_NETS = [ipaddress.ip_network(n) for n in (
    "127.0.0.0/8", "0.0.0.0/32", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "::1/128", "::/128", "2001:db8::/32")]
# Invented private, LAN, carrier-range (tailnet-style) and reserved-range values that are really written in the plans, the runbook, the unit
# files and the tests, as test values or examples. Each is allowed by its exact value (no range), and any other value in these ranges fails.
INVENTED_VALUES = frozenset(ipaddress.ip_address(v).compressed for v in (
    "10.0.0.0", "10.0.0.1", "10.0.0.5", "10.1.1.1", "10.1.2.3", "10.9.8.7", "172.16.0.0", "192.168.0.0", "192.168.1.1", "192.168.1.2",
    "192.168.1.5",
    "100.64.0.0", "100.64.0.1", "100.64.0.5", "100.64.0.9", "100.64.1.1", "100.101.102.103", "100.101.102.104", "100.111.112.113",
    "100.121.122.123", "100.127.255.254",
    "fd7a:115c:a1e0::", "fd7a:115c:a1e0::1", "fd12:3456:789a::1", "fe80::1", "ff02::1", "64:ff9b::", "2002:7f00:1::"))
ALLOWED_MAIL = ("example.com", "example.org", "example.invalid", "yourdomain.com", "resend.dev", "anthropic.com")
# An address counts when it is not part of a longer number: a letter, a hyphen or a slash before it does NOT hide it (host names such
# as `host52.1.2.3` or `a-52.1.2.3`), and the hyphen forms some cloud host names use (`ip-52-1-2-3`, `ec2-52-1-2-3`) are read too.
IPV4 = re.compile(r"(?<!\d)(?<!\d\.)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\d)(?!\.\d)")
IPV4_DASHED = re.compile(r"(?<![\w])(?:ip|ec2)-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})(?!\d)", re.I)
# A user name after a home folder: C:\Users\<name>, C:/Users/<name>, /c/Users/<name>, \\Users\\<name> (escaped in code or JSON),
# /Users/<name> and /home/<name>. The folder word must start a path (not `lib/home/` or `Left/Right/Home/End`); a placeholder
# (starting with <, $, %, { or ~) is fine.
USER_PATH = re.compile(r"(?:(?<![\w.~-])|(?<=:)|(?<![\w.~-]/)(?<=/[A-Za-z]))[\\/]+(?:Users|home)[\\/]+([^\\/\s\"'`<>|]+)", re.I)
MAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
SCRIPTS = ("deploy/windows/open-server-dashboard.ps1", "deploy/windows/update-server.ps1")
TEXT_SUFFIXES = {".md", ".ps1", ".sh", ".yml", ".yaml", ".service", ".timer", ".conf", ".txt", ""}
DOC_SUFFIXES = {".md", ".html", ".svg", ".json", ".txt", ".ps1", ".sh", ".service"}
CODE_SUFFIXES = {".py", ".js", ".css", ".html", ".json", ".md", ".txt", ".sh", ".ps1", ".yml", ".yaml", ".svg"}
PLACEHOLDER_START = "<$%{~"
THIS_FILE = "tests/test_docs_private_details.py"

# The values that are allowed to appear, each exactly (file, value) with its reason. Nothing else passes; the test never prints a value.
ALLOWED: dict[tuple[str, str], str] = {}


def _allow(reason: str, *pairs: tuple[str, str]) -> None:
    for pair in pairs:
        ALLOWED[pair] = reason


_allow("the server's own service account, named in the unit files, the runbook and the test of the unit file (not a person)",
       ("deploy/systemd/trading-agent-app-actions.service", "agent"), ("deploy/systemd/trading-agent-app-api.service", "agent"),
       ("docs/runbook.md", "agent"), ("tests/test_app_api.py", "agent"))
_allow("the service account of the tests' invented server path, used to prove such a path never reaches the phone",
       ("tests/test_app_bridge.py", "idev"), ("tests/test_app_feed.py", "agent"), ("tests/test_app_views.py", "idev"),
       ("tests/test_app_views.py", "x"), ("tests/test_app_views.py", "someone"))
_allow("well-known public resolver addresses written as the test values of a lock-out and a source-address test (nothing is contacted)",
       ("tests/test_app_auth.py", "1.1.1.1"), ("tests/test_app_auth.py", "9.9.9.9"), ("tests/test_app_auth.py", "8.8.8.8"),
       ("tests/test_test_guards.py", "1.1.1.1"))
_allow("an address just outside the tailnet range, written as the test value of an address the phone must refuse",
       ("tests/test_app_auth.py", "100.128.0.1"))
_allow("invented socket peers in the bytes of a /proc/net/tcp sample (the file's own format) for the open-files counter",
       ("tests/test_fdwatch.py", "104.16.1.1"), ("tests/test_fdwatch.py", "2.2.2.2"), ("tests/test_fdwatch.py", "1.2.3.4"))
_allow("fake DNS answers for the news-story guard (public, link-local cloud-metadata and private examples); nothing is resolved",
       ("tests/test_news_story.py", "151.101.1.1"), ("tests/test_news_story.py", "151.101.1.2"), ("tests/test_news_story.py", "93.184.216.34"),
       ("tests/test_news_story.py", "169.254.169.254"))

_allow("invented one-letter addresses used as the sender, the recipient or a bad value in a test (no such mailbox is meant)",
       *[(f, v) for f, v in (
           ("tests/conftest.py", "a@b.c"), ("tests/next_deals_answers.py", "a@b.c"), ("tests/next_deals_feeds_answers.py", "a@b.c"),
           ("tests/next_portfolio_answers.py", "a@b.c"), ("tests/next_research_answers.py", "a@b.c"), ("tests/test_app_bridge.py", "a@b.c"),
           ("tests/test_bulletin.py", "m@e.c"), ("tests/test_digest.py", "a@b.c"), ("tests/test_digest.py", "d@e.f"),
           ("tests/test_fixround4.py", "a@b.c"), ("tests/test_followed_fix2.py", "a@b.c"), ("tests/test_health.py", "me@x.com"),
           ("tests/test_live_offers_integrity.py", "a@b.c"), ("tests/test_news_channels.py", "me@x.y"), ("tests/test_stage9_health.py", "me@x.com"),
           ("tests/test_ui.py", "a@b.c"), ("tools/old_page_stage9_check.py", "a@b.c"))])
_allow("the good and the bad addresses of the alert-address tests (shapes the server must accept or refuse; none is a real mailbox)",
       *[("tests/test_stage9_settings_guards.py", v) for v in ("a@example.123", "a@example.c0m", "a_b-c@sub.domain.example.net", "b@c.com",
                                                               "x@y.c", "x@y.co")])
_allow("invented addresses on reserved test names in the phone-side scrubbing tests",
       ("tests/test_app_bridge.py", "me@example.test"), ("tests/test_app_feed.py", "user@example.test"), ("tests/test_app_views.py", "you@example.test"))
_allow("a user name in front of a host in a sample web address (the shape the guards must refuse); invented, nothing is contacted",
       ("tests/test_fixed_ip.py", "pw@203.0.113.7"), ("tests/test_news_story.py", "pw@money.rediff.com"),
       ("tests/next_pages_harness.js", "good.example@evil.example"))
_allow("well-known public resolver addresses (IPv6) written as accepted-host test values of the alert-address tests; nothing is contacted",
       ("tests/test_stage9_alert_addresses_internal.py", "2001:4860::1"), ("tests/test_stage9_alert_addresses_internal.py", "2606:4700::1111"))
_allow("the tail of a percent-encoded host (`%31%32%37.0.0.1`) written as a refused value of the alert-address tests",
       ("tests/test_stage9_alert_addresses_internal.py", "37.0.0.1"))
_allow("the account name of a git remote written in the self-update tests (git@github.com is the form every GitHub ssh address has)",
       ("tests/test_self_update.py", "abc@github.com"), ("tests/test_self_update.py", "git@github.com"))


BINARY_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pdf", ".zip",
                   ".gz", ".pyc", ".mp3", ".mp4"}
SCAN_DIRS = (".github", "docs", "deploy", "tests", "tools")
IPV6 = re.compile(r"(?<![\w:.])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?:\.\d{1,3}){0,3}(?![\w:])")


def _decode(raw: bytes) -> str | None:
    """The text of a file, or None for a binary one: UTF-8 (a BOM is dropped), or UTF-16 when it starts with a BOM."""
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError:
            return None
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def _files() -> list[Path]:
    """Every file in the root, `.github`, `docs`, `deploy`, `tests` and `tools` that is not on the short list of image, font and archive
    types (whether the rest is text is decided when it is read). `trading_agent/` is deliberately not scanned wholesale."""
    try:
        out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        names = [n for n in out.split("\0") if n]
    except (OSError, subprocess.CalledProcessError):     # no git (an exported tree): walk the same places
        names = [str(p.relative_to(ROOT)) for p in ROOT.rglob("*") if p.is_file()]
    keep = []
    for n in names:
        p = ROOT / n
        parts = Path(n).parts
        if not p.is_file() or n == THIS_FILE or "__pycache__" in parts or "node_modules" in parts or ".git" in parts:
            continue          # (this file holds the planted examples that prove the scanner works)
        if len(parts) > 1 and parts[0] not in SCAN_DIRS:
            continue          # root files are scanned; other folders (trading_agent, state, ledger folders) are not
        if p.suffix.lower() in BINARY_SUFFIXES:
            continue
        keep.append(p)
    return keep


def _lines():
    for p in _files():
        try:
            text = _decode(p.read_bytes())
        except OSError:
            continue
        if text is None:
            continue
        for i, line in enumerate(text.splitlines(), 1):
            yield p.relative_to(ROOT).as_posix(), i, line


def _hits(kind: str) -> list[str]:
    """``file:line`` of every value of this kind that is not a placeholder and not on the allow-list. Never the value."""
    out = []
    for name, i, line in _lines():
        if kind == "ip":
            found = [m.groups() for m in IPV4.finditer(line)] + [m.groups() for m in IPV4_DASHED.finditer(line)]
            for g in found:
                parts = [int(x) for x in g]
                if max(parts) > 255:
                    continue
                text = ".".join(map(str, parts))
                if not any(ipaddress.ip_address(text) in n for n in ALLOWED_NETS if n.version == 4) and (name, text) not in ALLOWED and text not in INVENTED_VALUES:
                    out.append(f"{name}:{i}")
        elif kind == "ip6":
            for m in IPV6.finditer(line):
                if re.fullmatch(r"::\d+", m.group(0)):
                    continue                                       # a slice such as `dates[::40]`, not an address
                try:
                    ip6 = ipaddress.ip_address(m.group(0))
                except ValueError:
                    continue                                       # a time, a MAC address, a version: not an address
                if isinstance(ip6, ipaddress.IPv6Address) and not any(ip6 in n for n in ALLOWED_NETS if n.version == 6) \
                        and (name, ip6.compressed) not in ALLOWED and ip6.compressed not in INVENTED_VALUES:
                    out.append(f"{name}:{i}")
        elif kind == "user":
            out += [f"{name}:{i}" for m in USER_PATH.finditer(line)
                    if m.group(1)[0] not in PLACEHOLDER_START and (name, m.group(1)) not in ALLOWED]
        else:
            for m in MAIL.finditer(line):
                dom = m.group(1).lower()
                if not any(dom == a or dom.endswith("." + a) for a in ALLOWED_MAIL) and (name, m.group(0)) not in ALLOWED:
                    out.append(f"{name}:{i}")
    return out


def test_the_scan_sees_files():
    names = {p.relative_to(ROOT).as_posix() for p in _files()}
    assert "docs/runbook.md" in names and "README.md" in names and set(SCRIPTS) <= names
    assert "tests/test_ui.py" in names and "tools/old_page_stage9_check.py" in names


def test_no_public_ip_address_in_the_documents_or_deploy_files():
    assert _hits("ip") == []


def test_no_public_ipv6_address_anywhere_scanned():
    assert _hits("ip6") == []


def test_no_windows_user_name_in_a_path():
    assert _hits("user") == []


def test_no_personal_email_address():
    assert _hits("mail") == []


def test_the_scanner_itself_catches_what_it_is_for(tmp_path, monkeypatch):
    """Adversarial: planted examples are found, the allowed ones are not (all invented or documentation values)."""
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    bad = ["host 8.8.4.4 here", "C:\\Users\\alice\\.ssh\\k", "mail bob@gmail.com now", "ssh 52.1.2.3:22", "ip=1.1.1.1.", "C:/Users/carol/x"]
    good = ["loop 127.0.0.1", "lan 192.168.1.5 and 10.1.2.3", "tail 100.64.1.1", "doc 203.0.113.10:443 198.51.100.7 192.0.2.1",
            "version 999.1.1.1 is not an address", "C:\\Users\\<you>\\.ssh\\k", "you@example.com a@mail.example.org b@yourdomain.com c@resend.dev d@x.anthropic.com",
            "0.0.0.0", "1.2.3.4.5 is a version"]
    f.write_text("\n".join(bad + good) + "\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    assert set(me._hits("ip")) == {"x.md:1", "x.md:4", "x.md:5"}
    assert {h for h in me._hits("user")} == {"x.md:2", "x.md:6"}
    assert {h for h in me._hits("mail")} == {"x.md:3"}
    assert all(int(h.split(":")[1]) <= len(bad) for h in me._hits("ip") + me._hits("user") + me._hits("mail"))


def test_the_scanner_reads_user_paths_in_every_spelling_and_addresses_hidden_in_host_names(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    bad = ["/Users/alice/x", "path /home/bob/.env", "/c/Users/dave/k", "C:\\\\Users\\\\erin\\\\k", "\"\\\\Users\\\\fay\\\\x\"", "d:/users/gus/x",
           "host52.1.2.3 here", "name-203x.example 8.8.4.4x", "ec2-52-1-2-3.compute.example", "ip-52-1-2-3", "a52.1.2.3:22", "v8.8.4.4"]
    good = ["/home/<you>/x", "/home/$USER/x", "%USERPROFILE%", "app/lib/home/home_screen.dart", "keys Left/Right/Home/End move", "/api/users/1",
            "C:\\Users\\<you>\\x", "1.2.3.4.5", "v1.2.3", "ip-300-1-2-3", "host 10.1.2.3 and 127.0.0.1"]
    f.write_text("\n".join(bad + good) + "\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    found = set(me._hits("user")) | set(me._hits("ip"))
    assert found == {f"x.md:{n}" for n in range(1, len(bad) + 1)}, sorted(found)


def test_a_hit_names_the_file_and_line_and_never_the_value(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    f.write_text("C:\\Users\\zoe\\k and 52.1.2.3 and zoe@gmail.com\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    for kind in ("ip", "user", "mail"):
        hits = me._hits(kind)
        assert hits == ["x.md:1"] and not any(v in h for h in hits for v in ("zoe", "52.1.2.3", "gmail"))


def test_the_allow_list_is_exact_per_file_and_per_value(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    (tmp_path / "tests").mkdir()
    a, b = tmp_path / "tests" / "test_app_auth.py", tmp_path / "tests" / "other.py"
    a.write_text("1.1.1.1 and 7.7.7.7 and /home/idev/x\n", encoding="utf-8")        # an allowed value and a different one in an allowed file
    b.write_text("1.1.1.1\n", encoding="utf-8")                                      # the allowed value in a file that is not listed
    monkeypatch.setattr(me, "_files", lambda: [a, b])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    assert me._hits("ip") == ["tests/test_app_auth.py:1", "tests/other.py:1"]
    assert me._hits("user") == ["tests/test_app_auth.py:1"]                           # (idev is allowed only in the files listed for it)


def test_the_scan_covers_the_root_github_docs_deploy_tests_and_tools_of_every_text_type(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    scanned = ("docs/a.html", "docs/a.svg", "docs/a.json", "docs/a.txt", "docs/a.ps1", "docs/a.sh", "docs/a.service", "docs/a.md", "docs/a.csv",
               "docs/a.yml", "docs/noext", "tests/t.py", "tests/t.js", "tests/t.json", "tests/t.toml", "tools/t.py", "tools/t.js", "tools/t.cfg",
               "deploy/d.service", "deploy/d.conf", "deploy/d.xml", "README.md", "README.txt", ".env.example", "pyproject.toml",
               ".github/workflows/ci.yml", ".github/CODEOWNERS", "deploy/windows/x.ps1")
    skipped = ("docs/a.png", "docs/a.JPG", "docs/f.woff2", "tests/t.ttf", "tools/t.pdf", "trading_agent/x.py", "state/x.json", "other/x.md")
    for rel in scanned + skipped:
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("x\n", encoding="utf-8")
    monkeypatch.setattr(me, "ROOT", tmp_path)

    def no_git(*a, **k):
        raise OSError("no git")
    monkeypatch.setattr(me.subprocess, "run", no_git)
    names = {p.relative_to(tmp_path).as_posix() for p in me._files()}
    assert names == set(scanned)


def test_text_is_decided_by_decoding_utf8_and_utf16_with_a_bom_are_read_and_binaries_are_skipped(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    monkeypatch.setattr(me, "ROOT", tmp_path)
    u8, u16, u16be, binary = tmp_path / "a.txt", tmp_path / "b.txt", tmp_path / "c.txt", tmp_path / "d.dat"
    u8.write_bytes(b"\xef\xbb\xbfhost 52.1.2.3\n")
    u16.write_bytes("host 52.1.2.4\n".encode("utf-16"))
    u16be.write_bytes(b"\xfe\xff" + "host 52.1.2.5\n".encode("utf-16-be"))
    binary.write_bytes(b"\x00\xff\xfe\x81 52.1.2.6 \xff\xff")
    monkeypatch.setattr(me, "_files", lambda: [u8, u16, u16be, binary])
    assert me._hits("ip") == ["a.txt:1", "b.txt:1", "c.txt:1"]


def test_the_ranges_are_no_longer_allowed_as_a_whole_only_the_exact_invented_values(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    bad = ["tail 100.64.9.9", "lan 192.168.77.7", "lan 10.77.77.7", "box 172.31.5.5", "net 100.127.0.1"]
    good = ["loop 127.0.0.1 doc 203.0.113.9 192.0.2.4 198.51.100.4", "lan 192.168.1.5", "tail 100.101.102.103"]
    f.write_text("\n".join(bad + good) + "\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    assert set(me._hits("ip")) == {f"x.md:{n}" for n in range(1, len(bad) + 1)}


def test_ipv6_literals_follow_the_same_public_private_rule(tmp_path, monkeypatch):
    import tests.test_docs_private_details as me
    f = tmp_path / "x.md"
    bad = ["host [2a00:1450:4001::200e]:443", "ssh 2606:4700:4700::1111", "fd00:aaaa:bbbb::5 is mine", "fe80::dead:beef", "url https://[2001:4860:4860::8888]/x",
           "mapped ::ffff:52.1.2.3 here"]
    good = ["loopback ::1 and [::1]:80", "unspecified ::", "doc 2001:db8::1", "a time 12:30:45 and 10:00", "a mac 00:1a:2b:3c:4d:5e", "a slice dates[::40]",
            "a scope ::", "fd7a:115c:a1e0::1", "C++ std::string and Foo::bar"]
    f.write_text("\n".join(bad + good) + "\n", encoding="utf-8")
    monkeypatch.setattr(me, "_files", lambda: [f])
    monkeypatch.setattr(me, "ROOT", tmp_path)
    assert set(me._hits("ip6")) == {f"x.md:{n}" for n in range(1, len(bad) + 1)}, sorted(me._hits("ip6"))
    assert not any(v in h for h in me._hits("ip6") for v in ("2a00", "2606", "fd00", "fe80"))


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
    assert "Write-Host" in block and "-ForegroundColor Red" in block and "exit 1" in block      # round 2: Write-Host (Write-Error can stop the script first)
    assert "Write-Error" not in text


@pytest.mark.parametrize("script", SCRIPTS)
def test_the_script_waits_for_a_key_before_every_exit_so_the_sentence_can_be_read(script):
    """Text test only: PowerShell is not run here (no pwsh in the container), so the scripts' behaviour was NOT executed."""
    text = (ROOT / script).read_text(encoding="utf-8")
    exits = [m.start() for m in re.finditer(r"\bexit 1\b", text)]
    assert exits, script
    for at in exits:
        before = text[max(0, text.rfind("\n", 0, text.rfind("\n", 0, at))):at]        # this line and the one above it
        assert 'Read-Host "Press Enter to close"' in before, (script, text[:at].count("\n") + 1)
    block = text[text.index("IsNullOrWhiteSpace($Server)"):]
    assert block.index('Read-Host "Press Enter to close"') < block.index("exit 1")


@pytest.mark.parametrize("script", SCRIPTS)
def test_the_sentence_is_shown_with_write_host_before_the_wait_whatever_the_error_preference_is(script):
    """Text test only (no PowerShell here, not executed): each stop shows its sentence with Write-Host in red, then waits, then exits."""
    text = (ROOT / script).read_text(encoding="utf-8")
    for m in re.finditer(r"\bexit 1\b", text):
        head = text[max(0, text.rfind("\n", 0, m.start() - 200)):m.start()]
        said, waited = head.rfind("Write-Host"), head.rfind("Read-Host")
        assert 0 <= said < waited, (script, text[:m.start()].count("\n") + 1)
        assert "-ForegroundColor Red" in head[said:waited]


def test_the_runbook_tells_the_owner_the_one_time_step():
    text = (ROOT / "docs/runbook.md").read_text(encoding="utf-8")
    assert "setx TRADING_SERVER_IP" in text and "<server-ip>" in text
