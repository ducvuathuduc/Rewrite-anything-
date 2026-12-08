"""pytest-style tests: literal calls are harvested, the others are skipped."""

from calc.ops import add, greet as hello


def test_add():
    assert add(1, 2) == 3
    assert add(-5, 10) == 5


def test_add_non_literal():
    x = 3
    assert add(x, 1) == 4
    assert add(a=1, b=2) == 3


def test_greet():
    assert hello("Lan") == "Xin chào, Lan"
