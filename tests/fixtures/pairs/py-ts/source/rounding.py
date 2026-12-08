"""Source Unit for the Python to TypeScript offline parity test (task 13.6).

Python's round() rounds a tie to the even neighbour (banker's rounding):
round(0.5) == 0, round(1.5) == 2, round(2.5) == 2, round(-2.5) == -2.
NaN and the infinities are returned unchanged, so the Unit never raises.
"""

import math


def round_half_even(x: float) -> float:
    if not math.isfinite(x):
        return x
    return float(round(x))
