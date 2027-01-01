"""The one setting the Telegram bot may save: MONTHLY_REPORT, on or off (the bot's /monthly, after a confirm).

The phone side must not reach the dashboard's settings save (tests/test_stage9_phone_side_scan.py), and it does not: this module
takes no setting name and no text, only a yes or a no, so nothing else in ``.env`` can be changed through it. The file is written
the way the dashboard writes it: under the same lock, atomically, and never when automatic real trading is armed in it (the dashboard
asks for a typed word there, and there is no place to type one here).
"""

from __future__ import annotations

from pathlib import Path

from .config import _bool, parse_dotenv, save_needs_word

KEY = "MONTHLY_REPORT"


def saved(env_path: Path) -> bool:
    """What ``.env`` says now (off when it says nothing)."""
    from .config import decode_dotenv
    from .ui import _env_target, _read_env_bytes
    return _bool(parse_dotenv(decode_dotenv(_read_env_bytes(_env_target(env_path)))).get(KEY), False)


def save(env_path: Path, on: bool) -> None:
    """Write MONTHLY_REPORT. ValueError, with nothing written, when the file is missing, unreadable or armed."""
    from .ui import _ENV_LOCK, _env_target, _plan_env_save, _read_env_bytes, _replace_file
    with _ENV_LOCK:
        target = _env_target(env_path)
        if not target.is_file():
            raise ValueError("The settings file (.env) was not found, so nothing was saved.")
        before = _read_env_bytes(target)
        _, after, judged = _plan_env_save(before, {KEY: "true" if on is True else "false"})
        if after == before:
            return
        if save_needs_word(judged):
            raise ValueError("Automatic real trading is switched on, so no setting can be saved from Telegram. Nothing was saved.")
        _replace_file(target, after)
