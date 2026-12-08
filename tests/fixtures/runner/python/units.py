"""Fixture Units for tests/harness/runner.test.ts (task 4.4)."""

import random
import time

print("import-time output goes to stderr")


def add(a, b):
    return a + b


def fail(message):
    raise ValueError(message)


def shout(s):
    print("hi", s)
    return s.upper()


def push(xs):
    xs.append(4)
    return len(xs)


def stamp():
    return [int(time.time() * 1000), random.random()]


def echo(x):
    return x
