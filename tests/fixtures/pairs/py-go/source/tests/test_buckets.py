"""Real_Inputs for bucket: every literal call below is harvested."""

from pricing.buckets import bucket


def test_same_sign():
    assert bucket(7, 2) == 3
    assert bucket(-7, -2) == 3
    assert bucket(6, 3) == 2


def test_negative_operand_rounds_down():
    assert bucket(-7, 2) == -4
    assert bucket(7, -2) == -4
    assert bucket(-6, 3) == -2


def test_zero():
    assert bucket(0, 5) == 0
