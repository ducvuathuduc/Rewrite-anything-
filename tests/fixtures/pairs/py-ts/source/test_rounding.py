"""The Unit's own tests; the harvester reads these literal calls as Real_Inputs."""

from rounding import round_half_even


def test_ties_go_to_even():
    assert round_half_even(0.5) == 0.0
    assert round_half_even(1.5) == 2.0
    assert round_half_even(2.5) == 2.0
    assert round_half_even(-0.5) == 0.0
    assert round_half_even(-1.5) == -2.0
    assert round_half_even(-2.5) == -2.0


def test_non_ties():
    assert round_half_even(2.4) == 2.0
    assert round_half_even(2.6) == 3.0
    assert round_half_even(-3.7) == -4.0
    assert round_half_even(1234.5678) == 1235.0
