"""Fixture Unit for tests/harness/protocol.test.ts (task 4.5): reports what it
sees of the clock, zone, locale and random source, as one JSON string."""

import datetime
import json
import locale
import random
import time


def observe():
    return json.dumps({
        "nowMs": int(round(time.time() * 1000)),
        "localHour": datetime.datetime.now().hour,
        "offsetMin": int(datetime.datetime.now().astimezone().utcoffset().total_seconds() // 60),
        "decimal": locale.localeconv()["decimal_point"],
        "random": random.random(),
    })
