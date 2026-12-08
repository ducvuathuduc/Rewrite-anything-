"""Self-test for twinport_preamble.py: applies a Pinned_Environment, reads every pinned
source, re-applies it and reads again, and prints one JSON line to stdout.

Usage: python harness/python/selftest.py '{"instant":"...","zone":"...","locale":"...","seed":1}'
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from twinport_preamble import apply_pinned  # noqa: E402  (must load before the "Unit" imports)

import datetime  # noqa: E402
import locale  # noqa: E402
import random  # noqa: E402
import time  # noqa: E402

env = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}


def observe() -> dict:
    now = datetime.datetime.now()
    return {
        "time": time.time(),
        "timeNs": time.time_ns(),
        "perfCounter": time.perf_counter(),
        "monotonic": time.monotonic(),
        "nowIso": now.isoformat(),
        "nowAwareIso": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "utcnowIso": datetime.datetime.utcnow().isoformat(),
        "todayIso": datetime.date.today().isoformat(),
        "localHour": time.localtime().tm_hour,
        "timestamp": now.timestamp(),
        "isinstanceReal": isinstance(now, datetime.datetime)
        and isinstance(datetime.datetime(2020, 1, 1), datetime.datetime),
        "localeConv": locale.localeconv()["decimal_point"],
        "random": [random.random(), random.random(), random.random()],
    }


applied = apply_pinned(env)
first = observe()
random.random()  # advance the sequence so the next apply_pinned has something to reset
apply_pinned(env)
again = observe()

rejected = None
try:
    apply_pinned({**env, "seed": -1})
except ValueError as err:
    rejected = str(err)
after_reject = time.time()

sys.stdout.write(json.dumps({
    "applied": applied,
    "first": first,
    "again": again,
    "rejected": rejected,
    "afterReject": after_reject,
}) + "\n")
