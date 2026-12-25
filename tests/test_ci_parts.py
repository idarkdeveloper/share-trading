"""GitHub runs the suite in four parts on four machines. Every test must be in exactly one of them, and a wrong setting must stop the run."""
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from .conftest import part_of_the_tests

CI = Path(__file__).resolve().parent.parent / ".github" / "workflows" / "ci.yml"


def _items(ids):
    return [SimpleNamespace(nodeid=i) for i in ids]


def test_every_test_is_in_exactly_one_part_whatever_order_they_were_found_in():
    ids = [f"tests/test_{f}.py::test_{n}" for f in "abc" for n in range(11)]
    parts = [[i.nodeid for i in part_of_the_tests(_items(ids), f"{p}/4")] for p in range(1, 5)]
    assert sorted(sum(parts, [])) == sorted(ids) and max(map(len, parts)) - min(map(len, parts)) <= 1
    for p in range(1, 5):   # another machine may list the files in another order: the same tests, and the order found is kept
        found = ids[::-1]
        again = [i.nodeid for i in part_of_the_tests(_items(found), f"{p}/4")]
        assert set(again) == set(parts[p - 1]) and again == [i for i in found if i in set(again)]


@pytest.mark.parametrize("bad", ["0/4", "5/4", "1", "1/0", "a/b", "1/4/2", "-1/4"])
def test_a_wrong_part_stops_the_run_instead_of_leaving_tests_out(bad):
    with pytest.raises(pytest.UsageError):
        part_of_the_tests(_items(["a", "b"]), bad)


def test_github_runs_all_the_parts():
    yml = CI.read_text(encoding="utf-8")
    parts = [int(n) for n in re.search(r"^\s+part: \[([\d, ]+)\]", yml, flags=re.M).group(1).split(",")]
    assert parts == list(range(1, len(parts) + 1))
    assert f"TEST_PART: ${{{{ matrix.part }}}}/{len(parts)}" in yml and "fail-fast: false" in yml
