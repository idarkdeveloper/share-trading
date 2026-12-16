"""No label of the new laptop dashboard may read the real clock. The page's own clock (`deps.now()`, the shell's `clock`) is passed to every time it shows;
`Format.ist(value, now)` never reads the real clock itself. This scan rejects, under trading_agent/ui/next/, outside the lines that own the clock:
`F.ist(` / `Format.ist(` with one argument, `new Date()` with no argument, `Date.now()`, and `.format()` with no argument (an Intl.DateTimeFormat then formats today)."""
from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent / "trading_agent" / "ui" / "next"
OWNS_THE_CLOCK = re.compile(r"\b(now|clock):\s*function\s*\(\)\s*\{\s*return Date\.now\(\);\s*\}")   # the registration lines: a page is handed the clock here
SHELL_CLOCK = re.compile(r"\bfunction shellClock\(\)\s*\{\s*return Date\.now\(\);\s*\}")   # the shell's own helper, in app.js only
IST = re.compile(r"\b(?:F|Format)\.ist\(")


def _code(text: str) -> str:
    out = []
    for line in text.splitlines():
        if line.lstrip().startswith(("//", "*", "/*")):
            out.append("")
            continue
        out.append(re.sub(r"\s//\s.*$", "", line))
    return "\n".join(out)


def _args(text: str, start: int) -> list[str]:
    """The top-level arguments of the call whose '(' is just before `start` (strings and brackets respected)."""
    depth, args, cur, i, quote = 1, [], "", start, None
    while i < len(text) and depth:
        c = text[i]
        if quote:
            cur += c
            if c == "\\":
                cur += text[i + 1:i + 2]
                i += 1
            elif c == quote:
                quote = None
        elif c in "\"'`":
            quote = c
            cur += c
        elif c in "([{":
            depth += 1
            cur += c
        elif c in ")]}":
            depth -= 1
            if depth:
                cur += c
        elif c == "," and depth == 1:
            args.append(cur)
            cur = ""
        else:
            cur += c
        i += 1
    if cur.strip() or args:
        args.append(cur)
    return [a for a in args if a.strip()]


def scan(text: str, name: str = "") -> list[str]:
    code = _code(text)
    found = []
    for m in IST.finditer(code):
        if len(_args(code, m.end())) < 2:
            found.append(f"ist with one argument: {code[m.start():m.start() + 60]!r}")
    if re.search(r"new Date\(\s*\)", code):
        found.append("new Date() with no argument")
    for line in code.splitlines():
        if "Date.now()" in line and not OWNS_THE_CLOCK.search(line) and not (name == "app.js" and SHELL_CLOCK.search(line)):
            found.append(f"Date.now(): {line.strip()[:80]!r}")
    if re.search(r"\.format\(\s*\)", code):
        found.append(".format() with no argument")
    return found


def test_no_page_file_reads_the_real_clock_or_leaves_ist_without_a_clock():
    bad = {}
    for path in sorted(ROOT.rglob("*.js")):
        found = scan(path.read_text(encoding="utf-8"), path.name if path.parent == ROOT else "")
        if found:
            bad[str(path.relative_to(ROOT))] = found
    assert bad == {}


@pytest.mark.parametrize("text, kinds", [
    ("var a = F.ist(s.since);", 1),
    ("var a = Format.ist(x.at)", 1),
    ("var a = F.ist(f(x, y));", 1),
    ("var a = F.ist(o.asOf, null);", 0),
    ("var a = F.ist(o.asOf, now);", 0),
    ("var a = F.ist([1, 2]);", 1),
    ("var n = new Date();", 1),
    ("var n = new Date(now);", 0),
    ("var n = new Date(NaN);", 0),
    ("var n = Date.now();", 1),
    ("now: function () { return Date.now(); },", 0),
    ("clock: function () { return Date.now(); }", 0),
    ("var t = Date.now() - 5;", 1),
    ("var s = fmt.format();", 1),
    ("var s = fmt.format(date);", 0),
    ("// F.ist(x) and Date.now() in a comment", 0),
])
def test_the_scan_sees_each_form_it_is_meant_to_reject(text, kinds):
    assert len(scan(text)) == kinds


def test_only_the_shells_own_helper_may_read_the_clock_in_its_own_file():
    helper = "function shellClock() { return Date.now(); }"
    assert scan(helper, "app.js") == [] and len(scan(helper, "other.js")) == 1 and len(scan(helper)) == 1 and len(scan("var n = Date.now();", "app.js")) == 1
