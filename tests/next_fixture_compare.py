"""One place for comparing a fixture rebuilt by the engine with the saved file.

The saved fixtures hold floats the engine computed. The last digit of such a float can differ between Python versions and math libraries (for example 0.009068063874346444
against 0.009068063874346458), which is no change of logic. `same` walks both structures: the same keys (order does not matter), the same types, the same strings,
integers, booleans and Nones exactly, and floats equal within a relative 1e-9 and an absolute 1e-12. A changed key, a changed string, a different type or a float off by more
than that still fails, and `assert_same` names where. Nothing is rounded in the saved file.
"""
from __future__ import annotations

import math
from typing import Any

REL = 1e-9
ABS = 1e-12


def _diff(a: Any, b: Any, path: str) -> str | None:
    if isinstance(a, bool) or isinstance(b, bool) or a is None or b is None:
        return None if (a is b or (type(a) is type(b) and a == b)) else f"{path}: {a!r} != {b!r}"
    if isinstance(a, float) or isinstance(b, float):
        if not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
            return f"{path}: {a!r} != {b!r} (different types)"
        if math.isnan(a) or math.isnan(b):
            return None if math.isnan(a) and math.isnan(b) else f"{path}: {a!r} != {b!r}"
        if math.isinf(a) or math.isinf(b):
            return None if a == b else f"{path}: {a!r} != {b!r}"
        if isinstance(a, int) != isinstance(b, int) and (isinstance(a, int) or isinstance(b, int)):
            if int(a) != a or int(b) != b or a != b:   # an integer in one file and a float in the other is a changed type unless they are the same whole number
                return f"{path}: {a!r} != {b!r} (int and float)"
            return f"{path}: {a!r} != {b!r} (int and float)"
        return None if math.isclose(a, b, rel_tol=REL, abs_tol=ABS) else f"{path}: {a!r} != {b!r} (beyond the tolerance)"
    if isinstance(a, dict) and isinstance(b, dict):
        if set(a) != set(b):
            return f"{path}: keys differ: only in the saved file {sorted(set(a) - set(b))}, only in the rebuilt {sorted(set(b) - set(a))}"
        for k in a:
            d = _diff(a[k], b[k], f"{path}.{k}" if path else str(k))
            if d:
                return d
        return None
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return f"{path}: lengths differ: {len(a)} != {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            d = _diff(x, y, f"{path}[{i}]")
            if d:
                return d
        return None
    if type(a) is not type(b):
        return f"{path}: {a!r} != {b!r} (different types)"
    return None if a == b else f"{path}: {a!r} != {b!r}"


def same(saved: Any, rebuilt: Any) -> bool:
    return _diff(saved, rebuilt, "") is None


def assert_same(saved: Any, rebuilt: Any, what: str = "") -> None:
    d = _diff(saved, rebuilt, "")
    assert d is None, f"{what + ': ' if what else ''}{d}"
