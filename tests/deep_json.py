"""Shared by the tests that feed a deeply nested file to a reader (Stage 9).

Whether ``json.loads`` raises ``RecursionError`` on very deep nesting depends on the interpreter (it does on 3.13, it does not on
every newer one). So the rule these tests assert is the one that holds everywhere:

    a deeply nested file never crashes the reader; if the interpreter cannot parse it, it reads as damaged (fail closed); if the
    interpreter parses it, it is judged like any other parsed content.

Each deep case is checked three ways on every interpreter: (a) naturally, with the branch chosen by what THIS interpreter does with
that exact text; (b) with ``json.loads`` forced to raise ``RecursionError`` (the fail-closed branch, even where nothing raises);
(c) with nesting shallow enough to parse anywhere (normal judgement, even where the interpreter would give up on deep text).
"""
import json

DEPTH = 100_000                       # deep enough to give up on some interpreters, parsed by others
SHALLOW_DEPTH = 20                    # parsed by every interpreter
_MARK = "[" * 64                      # no real state file has this many opening brackets in a row

MODES = ["natural", "forced", "shallow"]


def nest(depth: int = DEPTH) -> str:
    return "[" * depth + "]" * depth


def parses_here(text) -> bool:
    """True when ``json.loads`` of exactly this (well formed) text does not raise RecursionError on this interpreter."""
    if isinstance(text, (bytes, bytearray)):
        text = bytes(text).decode("utf-8")
    try:
        json.loads(text)
    except RecursionError:
        return False
    return True


def force_recursion_error(monkeypatch) -> None:
    """Make ``json.loads`` (as every module under test sees it) raise RecursionError for deeply nested text, whatever the interpreter."""
    real = json.loads

    def loads(s, *a, **k):
        probe = s.decode("utf-8", "replace") if isinstance(s, (bytes, bytearray)) else s
        if isinstance(probe, str) and _MARK in probe:
            raise RecursionError("maximum recursion depth exceeded while decoding a JSON array from a unicode string")
        return real(s, *a, **k)
    monkeypatch.setattr(json, "loads", loads)


def setup_mode(mode: str, monkeypatch) -> int:
    """Prepare a test for one of MODES; returns the nesting depth to build the file with (``reads_as_damaged`` says what to assert)."""
    if mode == "forced":
        force_recursion_error(monkeypatch)
    return SHALLOW_DEPTH if mode == "shallow" else DEPTH


def reads_as_damaged(mode: str, text) -> bool:
    """Which branch the reader must take for this text in this mode: unparseable -> damaged; parseable -> judged like any content."""
    if mode == "forced":
        return True
    if mode == "shallow":
        assert parses_here(text)
        return False
    return not parses_here(text)
