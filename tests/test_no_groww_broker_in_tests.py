"""No test, check tool or fixture builder written from now on builds settings with the broker "groww" (the owner's rule: nothing is ever run with it).
A check that needs the page's "real orders are on" state keeps the broker local and patches the answer the app asks (see `tools/old_page_stage9_check.py`
and `tests/next_health_answers.py`). This is a text scan over `tests/` and `tools/`: the places that already did it when the rule was made are listed
below with their exact count and a reason; a new place, or a changed count, fails. The old tests are not rewritten here."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_B = "bro" + "ker"
_G = "gro" + "ww"
# `broker="groww"`, `"broker": "groww"`, `broker = 'groww'`, `linked.broker = "groww"` (any quote) and the .env text `BROKER=groww`; and (fix round B1) the forms that name
# the setting as a text: `monkeypatch.setenv("BROKER", "groww")`, `setattr(settings, "broker", "groww")`, `os.environ["BROKER"] = "groww"`.
PATTERN = re.compile(rf"(?i)\b{_B}\b[\"']?\s*[=:]\s*[\"']{_G}[\"']|{_B}={_G}\b|setenv\(\s*[\"']{_B}[\"']\s*,\s*[\"']{_G}|setattr\w*\([^)]*[\"']{_B}[\"']\s*,\s*[\"']{_G}|[\"']{_B}[\"']\s*\]\s*=\s*[\"']{_G}")
SUFFIXES = {".py", ".js", ".json", ".ps1", ".md", ".txt", ".env"}

# file (relative to the repository) -> (number of matching lines, why it is allowed)
ALLOWED = {
    "tests/test_app_views.py": (1, "old phone-feed test: a settings object for the Groww-shaped fake broker the test itself builds (no client, no network)"),
    "tests/test_app_way_in.py": (1, "old test of the phone's way in: settings for a fake Groww session, no real key"),
    "tests/test_app_bridge.py": (2, "old phone-bridge tests: settings for fakes of the Groww client"),
    "tests/test_live_offers_integrity.py": (1, "old test of the offers book: settings for a fake Groww client"),
    "tests/test_groww_hours.py": (2, "old test of the Groww trading hours: settings and a linked settings object for a fake"),
    "tests/test_fixround4.py": (1, "old fix-round test: settings for a fake Groww client"),
    "tests/test_dotenv_armed.py": (7, ".env text and a stand-in settings class used to test how the saved file is read (the reader itself must understand the word)"),
    "tests/test_ui.py": (2, ".env text for the saved-file reader's own test (the reader must understand the word)"),
}


def _files() -> list[Path]:
    out = []
    for top in ("tests", "tools"):
        for p in sorted((ROOT / top).rglob("*")):
            if p.is_file() and p.suffix in SUFFIXES and "__pycache__" not in p.parts and p.name != Path(__file__).name:
                out.append(p)
    return out


def _count(path: Path) -> int:
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return 0
    return sum(1 for line in text.splitlines() if PATTERN.search(line))


def test_no_new_test_tool_or_fixture_builder_names_the_groww_broker() -> None:
    found = {str(p.relative_to(ROOT)): _count(p) for p in _files()}
    found = {k: v for k, v in found.items() if v}
    unexpected = {k: v for k, v in found.items() if k not in ALLOWED}
    assert not unexpected, f"these files build settings with the Groww broker (keep the broker local and patch the app's answer instead): {unexpected}"
    changed = {k: (found.get(k, 0), n) for k, (n, _why) in ALLOWED.items() if found.get(k, 0) != n}
    assert not changed, f"an allowed file's count changed (found, allowed): {changed}; lower the allowance when a place is cleaned up, never raise it"


def test_every_allowance_has_a_reason() -> None:
    for name, (n, why) in ALLOWED.items():
        assert n >= 1 and len(why) > 20, name
        assert (ROOT / name).is_file(), name


def test_the_rule_catches_the_forms_it_is_for() -> None:
    for line in (f'Settings(x, {_B}="{_G}")', f'{{"{_B}": "{_G}"}}', f"{_B} = '{_G}'", f"s.{_B} = \"{_G}\"", f"{_B.upper()}={_G}\\n", f'replace(s, {_B}="{_G}", y=1)',
                 f'monkeypatch.setenv("{_B.upper()}", "{_G}")', f"monkeypatch.setenv('{_B}',  '{_G}')", f'setattr(s, "{_B}", "{_G}")', f"setattr(settings, '{_B}', '{_G}')", f'object.__setattr__(s, "{_B}", "{_G}")',
                 f'os.environ["{_B.upper()}"] = "{_G}"', f"mock.patch.dict(os.environ, {{'{_B.upper()}': '{_G}'}})"):
        assert PATTERN.search(line), line
    for line in (f'{_B}="local"', f"{_G.title()}{_B.title()}(x)", f"{_B}_name = '{_G}'", f"live_orders={_G}", f'monkeypatch.setenv("{_B.upper()}", "local")', f'setattr(s, "{_B}", "local")', f'setenv("{_B.upper()}_x", "{_G}")'):
        assert not PATTERN.search(line), line
