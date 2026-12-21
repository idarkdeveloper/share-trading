"""The shared fixture comparison: tolerant only of the last digits of floats."""
import pytest

from tests.next_fixture_compare import assert_same, same


def test_the_last_digits_of_a_float_are_tolerated():
    assert same({"p": 0.009068063874346444}, {"p": 0.009068063874346458})
    assert same([1.0, [2.5e-300, {"x": 1e12}]], [1.0 + 1e-12, [2.5e-300 + 1e-313, {"x": 1e12 * (1 + 1e-10)}]])
    assert same({"v": 0.0}, {"v": 1e-13}) and same(float("nan"), float("nan")) and same(float("inf"), float("inf"))


@pytest.mark.parametrize("saved, rebuilt", [
    ({"p": 0.5}, {"p": 0.5001}), ({"p": 1e12}, {"p": 1e12 * (1 + 1e-8)}), ({"p": 0.0}, {"p": 1e-9}), ({"p": 1.0}, {"p": float("nan")}), (float("inf"), float("-inf")),
    ({"a": 1}, {"b": 1}), ({"a": 1}, {"a": 1, "b": 2}), ({"a": [1, 2]}, {"a": [1, 2, 3]}), ({"a": "x"}, {"a": "y"}), ({"a": "x"}, {"a": "x "}),
    ({"a": 1}, {"a": 2}), ({"a": 1}, {"a": 1.0}), ({"a": 1.0}, {"a": 1}), ({"a": True}, {"a": 1}), ({"a": 1}, {"a": True}), ({"a": None}, {"a": 0}), ({"a": 0}, {"a": None}),
    ({"a": 0.0}, {"a": None}), ({"a": "1.0"}, {"a": 1.0}), ({"a": [1.0]}, {"a": (1.0,)}), ({"a": {"b": 1.0}}, {"a": {"b": 1.1}}), ({"a": [{"b": 1}]}, {"a": [{"b": 2}]}),
])
def test_everything_else_still_fails(saved, rebuilt):
    assert not same(saved, rebuilt)
    with pytest.raises(AssertionError):
        assert_same(saved, rebuilt)


def test_the_message_names_where():
    with pytest.raises(AssertionError, match=r"x\.y\[1\]"):
        assert_same({"x": {"y": [1.0, 2.0]}}, {"x": {"y": [1.0, 2.5]}}, "fixture")
