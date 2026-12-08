"""Fixture Units for the Python adapter tests (task 12.2)."""

from decimal import Decimal
from typing import Callable, Optional


def add(a: int, b: int) -> int:
    print(f"add {a} {b}")
    return a + b


def scale(xs: list[float], k: float) -> None:
    for i in range(len(xs)):
        xs[i] = xs[i] * k


def greet(name, punct: Optional[str] = None) -> str:
    if not name:
        raise ValueError("empty name")
    return "Xin chào, " + name + (punct or "")


def price(amount: Decimal, tags: "dict[str, int]") -> Decimal:
    return amount * len(tags)


def apply(cb: Callable[[int], int], x: int) -> int:
    return cb(x)


def total(*xs: int) -> int:
    return sum(xs)


def _helper() -> None:
    pass
