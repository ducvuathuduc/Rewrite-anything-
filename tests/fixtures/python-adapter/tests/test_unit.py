"""unittest-style tests through a module alias."""

import unittest

import calc.ops as ops


class OpsTest(unittest.TestCase):
    def test_add(self):
        self.assertEqual(ops.add(2**3, 1), 9)
        self.assertEqual(ops.add(0, 0), 0)

    def test_scale(self):
        xs = [1.0, 2.5]
        ops.scale(xs, 2.0)
        ops.scale([1.0, 2.5], 2.0)
        self.assertEqual(xs, [2.0, 5.0])
