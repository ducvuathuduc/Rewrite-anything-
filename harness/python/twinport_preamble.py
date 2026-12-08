"""Twinport Python harness preamble: the Pinned_Environment for one Case (Requirement 6.3).

The runner imports this module before it imports the Unit, then calls
``apply_pinned(env)`` at the start of every Case. After that call, inside the Unit:

- ``time.time()``/``time_ns()`` return the pinned instant; ``monotonic()`` and
  ``perf_counter()`` (and their ``_ns`` forms) return 0; ``localtime()``,
  ``gmtime()``, ``ctime()``, ``asctime()`` and ``strftime()`` without a time
  argument read the pinned instant;
- ``datetime.datetime.now()``/``today()``/``utcnow()`` and ``datetime.date.today()``
  return the pinned instant (``datetime.datetime`` and ``datetime.date`` are
  replaced by subclasses whose ``isinstance``/``issubclass`` checks still accept
  the real classes);
- local-time conversion uses the pinned IANA zone: ``TZ`` plus ``time.tzset()``
  where it exists, and a ``tzinfo`` for the zone in the ``datetime`` overrides and,
  where ``tzset`` is missing (Windows), in the ``time`` local-time functions too;
- ``locale.setlocale(LC_ALL, ...)`` is set to the pinned BCP 47 locale;
- ``random.seed(seed)`` restarts the module-level random source.

Calling ``apply_pinned`` again resets every value, the random sequence included,
so a Case's Observation does not depend on the Cases that ran before it.

``apply_pinned`` raises ``ValueError`` naming the field when a value is invalid or
cannot be applied on this interpreter (Requirement 6.8). Zones other than UTC and
``Etc/GMT[+-]N`` need IANA zone data (``/usr/share/zoneinfo`` or the ``tzdata``
package, which Windows needs). Nothing here writes to stdout.
"""

from __future__ import annotations

import datetime as _dt
import locale as _locale
import math as _math
import os as _os
import random as _random
import re as _re
import sys as _sys
import time as _time
from typing import Any, Optional

__all__ = ["PINNED_DEFAULTS", "apply_pinned"]

#: Requirement 6.2 defaults, used for any field the caller leaves out or sets to None.
PINNED_DEFAULTS = {
    "instant": "2026-01-15T12:00:00.000Z",
    "zone": "UTC",
    "locale": "en-US",
    "seed": 1,
}

_INSTANT_RE = _re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z")
_LOCALE_RE = _re.compile(r"([A-Za-z]{2,3})(?:-([A-Za-z]{4}))?(?:-([A-Za-z]{2}|\d{3}))?")
_ETC_GMT_RE = _re.compile(r"Etc/GMT([+-])(\d{1,2})")
_UTC_ZONES = frozenset({"UTC", "Etc/UTC", "GMT", "Etc/GMT"})
_MAX_SEED = 4_294_967_295
_HAS_TZSET = hasattr(_time, "tzset")

# Originals, captured once at import time before anything is replaced.
_REAL_DATETIME = _dt.datetime
_REAL_DATE = _dt.date
_REAL_TIME = {
    name: getattr(_time, name)
    for name in (
        "time", "time_ns", "monotonic", "monotonic_ns", "perf_counter", "perf_counter_ns",
        "localtime", "gmtime", "mktime", "ctime", "asctime", "strftime",
    )
}
_EPOCH = _REAL_DATETIME(1970, 1, 1, tzinfo=_dt.timezone.utc)


class _State:
    ms: int = 0
    zone: str = "UTC"
    tz: _dt.tzinfo = _dt.timezone.utc
    installed: bool = False


_state = _State()


def _fail(field: str, value: Any, why: str) -> ValueError:
    return ValueError(f"Pinned_Environment {field} {value!r} rejected: {why}")


# --- validation (no side effects) -------------------------------------------------

def _parse_instant(instant: Any) -> int:
    match = _INSTANT_RE.fullmatch(instant) if isinstance(instant, str) else None
    if match is None:
        raise _fail("instant", instant, "expected ISO 8601 UTC with milliseconds, e.g. 2026-01-15T12:00:00.000Z")
    y, mo, d, h, mi, s, ms = (int(g) for g in match.groups())
    try:
        moment = _REAL_DATETIME(y, mo, d, h, mi, s, ms * 1000, tzinfo=_dt.timezone.utc)
    except ValueError:
        raise _fail("instant", instant, "not a real calendar instant") from None
    if y < 1970:
        raise _fail("instant", instant, "outside 1970-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z")
    return (moment - _EPOCH) // _dt.timedelta(milliseconds=1)


def _zone_tzinfo(zone: Any) -> _dt.tzinfo:
    if not isinstance(zone, str) or not zone:
        raise _fail("zone", zone, "expected an IANA zone name")
    if zone in _UTC_ZONES:
        return _dt.timezone.utc
    fixed = _ETC_GMT_RE.fullmatch(zone)
    if fixed is not None and int(fixed.group(2)) <= 14:
        # POSIX sign convention: Etc/GMT-7 is UTC+07:00.
        hours = -int(fixed.group(2)) if fixed.group(1) == "+" else int(fixed.group(2))
        name = "%s%02d" % ("+" if hours >= 0 else "-", abs(hours)) if hours else "GMT"
        return _dt.timezone(_dt.timedelta(hours=hours), name)
    try:
        import zoneinfo

        return zoneinfo.ZoneInfo(zone)
    except Exception:  # ZoneInfoNotFoundError, ValueError for malformed keys, ImportError
        raise _fail(
            "zone", zone,
            "no time zone data for it on this interpreter (install the tzdata package on Windows)",
        ) from None


def _locale_names(tag: Any) -> list[str]:
    match = _LOCALE_RE.fullmatch(tag) if isinstance(tag, str) else None
    if match is None:
        raise _fail("locale", tag, "expected a BCP 47 language[-Script][-REGION] tag, e.g. vi-VN")
    lang, script, region = match.group(1).lower(), match.group(2), match.group(3)
    if _sys.platform == "win32":
        # The Windows C runtime accepts any name and silently falls back, so check it with
        # LocaleNameToLCID: 0 is unknown, 0x1000 (LOCALE_CUSTOM_UNSPECIFIED) is unknown too.
        import ctypes

        name = "-".join(p for p in (lang, script.title() if script else None, region.upper() if region else None) if p)
        lcid = ctypes.windll.kernel32.LocaleNameToLCID(name, 0)
        if lcid in (0, 0x1000):
            raise _fail("locale", tag, "unknown to Windows")
        return [f"{name}.UTF-8", name]
    posix = f"{lang}_{region.upper()}" if region else lang
    return [f"{posix}.UTF-8", f"{posix}.utf8", posix]


def _check_seed(seed: Any) -> int:
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= _MAX_SEED:
        raise _fail("seed", seed, "expected an integer from 0 to 4294967295")
    return seed


# --- pinned clock and zone helpers ---------------------------------------------------

def _pinned_seconds() -> float:
    return _state.ms / 1000


def _pinned_utc() -> _dt.datetime:
    return _EPOCH + _dt.timedelta(milliseconds=_state.ms)


def _aware_local(seconds: float) -> _dt.datetime:
    """The instant ``seconds`` after the epoch in the pinned zone, without any OS call."""
    return _REAL_DATETIME.astimezone(_EPOCH + _dt.timedelta(seconds=seconds), _state.tz)


def _localize(naive: _dt.datetime) -> _dt.datetime:
    """Read a naive datetime as local time in the pinned zone (PEP 495 fold rules)."""
    return _REAL_DATETIME.replace(naive, tzinfo=_state.tz)


def _as(cls: type, d: _dt.datetime) -> Any:
    return cls(d.year, d.month, d.day, d.hour, d.minute, d.second, d.microsecond, d.tzinfo, fold=d.fold)


def _struct_time(d: _dt.datetime) -> _time.struct_time:
    dst = d.dst()
    offset = d.utcoffset()
    return _time.struct_time((
        d.year, d.month, d.day, d.hour, d.minute, d.second, d.weekday(), d.timetuple().tm_yday,
        1 if dst else 0, d.tzname(), int(offset.total_seconds()) if offset is not None else 0,
    ))


# --- datetime replacements -------------------------------------------------------------

class _PinnedMeta(type):
    """Keeps ``isinstance(real_value, datetime.datetime)`` true while the class is replaced."""

    _real: type

    def __instancecheck__(cls, obj: Any) -> bool:
        return isinstance(obj, cls._real)

    def __subclasscheck__(cls, sub: type) -> bool:
        return issubclass(sub, cls._real)


class _PinnedDate(_REAL_DATE, metaclass=_PinnedMeta):
    _real = _REAL_DATE

    @classmethod
    def today(cls):
        local = _aware_local(_pinned_seconds())
        return cls(local.year, local.month, local.day)

    @classmethod
    def fromtimestamp(cls, t):
        local = _aware_local(_math.floor(t))
        return cls(local.year, local.month, local.day)

    def __repr__(self) -> str:
        text = _REAL_DATE.__repr__(self)
        return "datetime." + text if type(self) is _PinnedDate and text.startswith("date(") else text


class _PinnedDatetime(_REAL_DATETIME, metaclass=_PinnedMeta):
    _real = _REAL_DATETIME

    @classmethod
    def now(cls, tz=None):
        if tz is None:
            return _as(cls, _REAL_DATETIME.replace(_aware_local(_pinned_seconds()), tzinfo=None))
        return _as(cls, _REAL_DATETIME.astimezone(_pinned_utc(), tz))

    @classmethod
    def today(cls):
        return cls.now()

    @classmethod
    def utcnow(cls):
        return _as(cls, _REAL_DATETIME.replace(_pinned_utc(), tzinfo=None))

    @classmethod
    def fromtimestamp(cls, t, tz=None):
        if tz is not None:
            return _as(cls, _REAL_DATETIME.fromtimestamp(t, tz))
        aware = _REAL_DATETIME.fromtimestamp(t, _dt.timezone.utc).astimezone(_state.tz)
        return _as(cls, _REAL_DATETIME.replace(aware, tzinfo=None))

    def timestamp(self) -> float:
        base = self if self.tzinfo is not None else _localize(self)
        return _REAL_DATETIME.timestamp(base)

    def astimezone(self, tz=None):
        base = self if self.tzinfo is not None else _localize(self)
        if tz is not None:
            return _REAL_DATETIME.astimezone(base, tz)
        local = _REAL_DATETIME.astimezone(base, _state.tz)
        # Like CPython: no argument gives a fixed-offset zone, not the zone object.
        fixed = _dt.timezone(local.utcoffset(), local.tzname())
        return _REAL_DATETIME.replace(local, tzinfo=fixed)

    def __repr__(self) -> str:
        text = _REAL_DATETIME.__repr__(self)
        return "datetime." + text if type(self) is _PinnedDatetime and text.startswith("datetime(") else text


for _cls, _real_cls in ((_PinnedDate, _REAL_DATE), (_PinnedDatetime, _REAL_DATETIME)):
    # Pickle and copy resolve the class by name, and find the replacement while it is installed.
    _cls.__module__ = _real_cls.__module__
    _cls.__name__ = _real_cls.__name__
    _cls.__qualname__ = _real_cls.__qualname__


# --- time replacements -------------------------------------------------------------------

def _time_time() -> float:
    return _pinned_seconds()


def _time_time_ns() -> int:
    return _state.ms * 1_000_000


def _zero() -> float:
    return 0.0


def _zero_ns() -> int:
    return 0


def _gmtime(secs: Optional[float] = None) -> _time.struct_time:
    return _REAL_TIME["gmtime"](_pinned_seconds() if secs is None else secs)


def _localtime(secs: Optional[float] = None) -> _time.struct_time:
    secs = _pinned_seconds() if secs is None else secs
    if _HAS_TZSET:
        return _REAL_TIME["localtime"](secs)
    return _struct_time(_aware_local(_math.floor(secs)))


def _mktime(t) -> float:
    if _HAS_TZSET:
        return _REAL_TIME["mktime"](t)
    year, month, day, hour, minute, second, _wday, _yday, isdst = tuple(t)[:9]
    # Normalise out-of-range fields the way C mktime does (month 13, day 0, second 60 ...).
    year, month = year + (month - 1) // 12, (month - 1) % 12 + 1
    naive = _REAL_DATETIME(year, month, 1) + _dt.timedelta(
        days=day - 1, hours=hour, minutes=minute, seconds=second)
    # tm_isdst 0 selects the later (standard-time) reading of an ambiguous wall time.
    naive = _REAL_DATETIME.replace(naive, fold=1 if isdst == 0 else 0)
    return float((_localize(naive) - _EPOCH) // _dt.timedelta(seconds=1))


def _asctime(t=None) -> str:
    return _REAL_TIME["asctime"](_localtime() if t is None else t)


def _ctime(secs: Optional[float] = None) -> str:
    return _REAL_TIME["asctime"](_localtime(secs))


def _strftime(fmt: str, t=None) -> str:
    t = _localtime() if t is None else t
    if not _HAS_TZSET and isinstance(t, _time.struct_time) and t.tm_zone is not None:
        # The Windows C runtime fills %Z and %z from the host zone; use the struct's own.
        offset = t.tm_gmtoff or 0
        z = "%s%02d%02d" % ("-" if offset < 0 else "+", abs(offset) // 3600, abs(offset) % 3600 // 60)

        def sub(m: "_re.Match[str]") -> str:
            return {"%%": "%%", "%Z": t.tm_zone.replace("%", "%%"), "%z": z}[m.group(0)]

        fmt = _re.sub(r"%[%Zz]", sub, fmt)
    return _REAL_TIME["strftime"](fmt, t)


_TIME_REPLACEMENTS = {
    "time": _time_time,
    "time_ns": _time_time_ns,
    "monotonic": _zero,
    "monotonic_ns": _zero_ns,
    "perf_counter": _zero,
    "perf_counter_ns": _zero_ns,
    "gmtime": _gmtime,
    "localtime": _localtime,
    "mktime": _mktime,
    "asctime": _asctime,
    "ctime": _ctime,
    "strftime": _strftime,
}


def _install() -> None:
    _dt.datetime = _PinnedDatetime  # type: ignore[misc]
    _dt.date = _PinnedDate  # type: ignore[misc]
    for name, fn in _TIME_REPLACEMENTS.items():
        setattr(_time, name, fn)
    _state.installed = True


# --- entry point --------------------------------------------------------------------------

def apply_pinned(env: Optional[dict] = None) -> dict:
    """Apply the Pinned_Environment for one Case. Call it at the start of every Case.

    ``env`` holds ``instant``, ``zone``, ``locale`` and ``seed``; a missing or None
    field takes its ``PINNED_DEFAULTS`` value. Returns the values applied plus how the
    zone and locale were applied.
    """
    env = env or {}

    def pick(field: str) -> Any:
        value = env.get(field)
        return PINNED_DEFAULTS[field] if value is None else value

    # Validate everything before changing anything, so a rejected env leaves no partial state.
    instant = pick("instant")
    ms = _parse_instant(instant)
    zone = pick("zone")
    tz = _zone_tzinfo(zone)
    locale_tag = pick("locale")
    locale_candidates = _locale_names(locale_tag)
    seed = _check_seed(pick("seed"))

    previous_locale = _locale.setlocale(_locale.LC_ALL)
    os_locale = None
    for name in locale_candidates:
        try:
            os_locale = _locale.setlocale(_locale.LC_ALL, name)
            break
        except _locale.Error:
            continue
    if os_locale is None:
        _locale.setlocale(_locale.LC_ALL, previous_locale)
        raise _fail("locale", locale_tag, "no installed C locale matches it (tried %s)" % ", ".join(locale_candidates))

    if not _state.installed:
        _install()
    if _HAS_TZSET:
        _os.environ["TZ"] = zone
        _time.tzset()
    _state.ms = ms
    _state.zone = zone
    _state.tz = tz
    _random.seed(seed)
    return {
        "instant": instant,
        "zone": zone,
        "locale": locale_tag,
        "seed": seed,
        "os_locale": os_locale,
        "zone_mode": "tzset" if _HAS_TZSET else "tzinfo",
        # PYTHONHASHSEED must be fixed by the parent; it cannot change after start-up.
        "hash_randomization": bool(_sys.flags.hash_randomization),
    }
