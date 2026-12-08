"""Source Unit for the Python to Go offline parity test (task 13.4).

Python's ``//`` rounds the quotient toward negative infinity; Go's ``/`` on
integers truncates toward zero. The two agree when both operands have the same
sign or the division is exact, and differ by one otherwise (-7 // 2 == -4, Go
gives -3).
"""


def bucket(n: int, size: int) -> int:
    return n // size
