"""Twinport Python runner harness: runs one Case of a Unit (task 4.4; Requirements 2.1, 3.2, 3.3).

Usage: python harness/python/twinport_runner.py [root]

Reads one Case line from stdin (see src/engine/harness-protocol.ts), applies the
Pinned_Environment, imports the Unit's module from ``root`` (default: the working
directory) and calls ``unit.symbol`` once, then writes exactly one Observation line
to stdout. ``unit.file`` "pkg/mod.py" is imported as module ``pkg.mod`` with ``root``
first on ``sys.path``, so package-relative imports work. The symbol may be a dotted
path ("Parser.parse"). A coroutine result is run with ``asyncio.run``.

- The Unit's stdout (``print``, ``sys.stdout.write``) is captured into the
  Observation's ``stdout`` field, capped at 1,048,576 UTF-8 bytes with
  ``stdoutOverflow`` set past the cap. Writes made while the module is imported go
  to stderr.
- An exception from the Unit (any ``BaseException``) gives a throw Observation whose
  kind is the exception class name.
- A problem of the harness itself (bad Case line, missing module or symbol, a value
  that has no Canonical form, a rejected Pinned_Environment) is written to stderr and
  the process exits non-zero, so the parent records the Case as missing.

Values on the wire (Canonical_Value):
  decode: int -> int; float -> float; str -> str; bytes -> bytes; decimal ->
          decimal.Decimal; list -> list; map -> dict; set -> set; datetime -> aware
          datetime (ZoneInfo of the zone, else UTC); null -> None. ``undefined`` and
          unhashable map keys or set members are unbuildable.
  encode: None, bool, int, float (repr text: "nan", "inf", "-0.0", "1e+21"), str,
          bytes/bytearray/memoryview, Decimal, list/tuple -> list, dict -> map,
          set/frozenset -> set, datetime -> datetime (a naive value is read in the
          pinned zone; the zone is the ZoneInfo key, omitted for UTC).
"""

from __future__ import annotations

import sys

# The Unit's checkout is read-only to the harness: no __pycache__ written into it.
sys.dont_write_bytecode = True

# The real stdout carries the one Observation line; capture it before anything can replace it.
_PROTO_OUT = sys.stdout.buffer
_STDERR = sys.stderr

import twinport_preamble as _pre  # noqa: E402  (must precede the Unit's import)

import base64 as _b64  # noqa: E402
import datetime as _dt  # noqa: E402
import decimal as _decimal  # noqa: E402
import importlib as _importlib  # noqa: E402
import io as _io  # noqa: E402
import json as _json  # noqa: E402
import math as _math  # noqa: E402
import os as _os  # noqa: E402

PROTOCOL_VERSION = 1
STDOUT_CAP_BYTES = 1_048_576
MAX_VALUE_DEPTH = 64

_UTC = _dt.timezone.utc
_EPOCH = _dt.datetime(1970, 1, 1, tzinfo=_UTC)


class HarnessError(Exception):
    pass


class Unbuildable(Exception):
    pass


class _Capture(_io.TextIOBase):
    """Stand-in for sys.stdout while the Unit runs: keeps up to the cap, flags overflow."""

    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.bytes = 0
        self.overflow = False

    @property
    def encoding(self) -> str:  # type: ignore[override]
        return "utf-8"

    def writable(self) -> bool:
        return True

    def isatty(self) -> bool:
        return False

    def write(self, s: str) -> int:
        if not isinstance(s, str):
            raise TypeError(f"write() argument must be str, not {type(s).__name__}")
        n = len(s.encode("utf-8", "surrogatepass"))
        if self.overflow or self.bytes + n > STDOUT_CAP_BYTES:
            self.overflow = True
        else:
            self.parts.append(s)
            self.bytes += n
        return len(s)

    def text(self) -> str:
        return "".join(self.parts)


# --- Canonical_Value decoding ---------------------------------------------------------

def _float(v):
    if v == "nan":
        return _math.nan
    if v == "inf":
        return _math.inf
    if v == "-inf":
        return -_math.inf
    try:
        return float(v)
    except (TypeError, ValueError):
        raise Unbuildable(f"float payload {v!r}") from None


def _hashable(x, what: str):
    try:
        hash(x)
    except TypeError:
        raise Unbuildable(f"{what} of type {type(x).__name__} is not hashable in Python") from None
    return x


def decode(c, depth: int = 1):
    if depth > MAX_VALUE_DEPTH + 1:
        raise Unbuildable(f"value nests deeper than {MAX_VALUE_DEPTH} levels")
    t = c.get("t") if isinstance(c, dict) else None
    v = c.get("v") if isinstance(c, dict) else None
    if t == "null":
        return None
    if t == "bool":
        return bool(v)
    if t == "int":
        return int(v)
    if t == "float":
        return _float(v)
    if t == "str":
        return v
    if t == "bytes":
        return _b64.b64decode(v)
    if t == "decimal":
        return _decimal.Decimal(v)
    if t == "list":
        return [decode(m, depth + 1) for m in v]
    if t == "set":
        return {_hashable(decode(m, depth + 1), "set member") for m in v}
    if t == "map":
        return {_hashable(decode(k, depth + 1), "map key"): decode(x, depth + 1) for k, x in v}
    if t == "datetime":
        zone = v.get("zone")
        tz = _UTC
        if zone:
            try:
                import zoneinfo

                tz = zoneinfo.ZoneInfo(zone)
            except Exception:
                raise Unbuildable(f"no time zone data for {zone!r} on this interpreter") from None
        return (_EPOCH + _dt.timedelta(milliseconds=int(v["ms"]))).astimezone(tz)
    if t == "undefined":
        raise Unbuildable("Python has no undefined value")
    raise Unbuildable(f"unknown Canonical tag {t!r}")


# --- Canonical_Value encoding ---------------------------------------------------------

def _float_text(f: float) -> str:
    if _math.isnan(f):
        return "nan"
    if _math.isinf(f):
        return "inf" if f > 0 else "-inf"
    return repr(f)


def _datetime(d) -> dict:
    if d.tzinfo is None:
        # The pinned datetime class reads a naive value in the pinned zone.
        aware = _dt.datetime.astimezone(d, _UTC)
    else:
        aware = d
    ms = (aware - _EPOCH) // _dt.timedelta(milliseconds=1)
    out: dict = {"ms": str(ms)}
    tz = d.tzinfo
    key = getattr(tz, "key", None)
    if isinstance(key, str) and key:
        out["zone"] = key
    elif tz is not None and tz is not _UTC:
        out["zone"] = str(tz)
    return {"t": "datetime", "v": out}


def encode(x, depth: int = 1) -> dict:
    if depth > MAX_VALUE_DEPTH:
        raise HarnessError(f"result nests deeper than {MAX_VALUE_DEPTH} levels (or is cyclic)")
    if x is None:
        return {"t": "null"}
    if isinstance(x, bool):
        return {"t": "bool", "v": x}
    if isinstance(x, int):
        return {"t": "int", "v": str(int(x))}
    if isinstance(x, float):
        return {"t": "float", "v": _float_text(x)}
    if isinstance(x, str):
        return {"t": "str", "v": x}
    if isinstance(x, (bytes, bytearray, memoryview)):
        return {"t": "bytes", "v": _b64.b64encode(bytes(x)).decode("ascii")}
    if isinstance(x, _decimal.Decimal):
        if not x.is_finite():
            raise HarnessError(f"Decimal {x} has no Canonical_Value form")
        return {"t": "decimal", "v": format(x, "f")}
    if isinstance(x, _dt.datetime):
        return _datetime(x)
    if isinstance(x, (list, tuple)):
        return {"t": "list", "v": [encode(m, depth + 1) for m in x]}
    if isinstance(x, dict):
        return {"t": "map", "v": [[encode(k, depth + 1), encode(m, depth + 1)] for k, m in x.items()]}
    if isinstance(x, (set, frozenset)):
        return {"t": "set", "v": [encode(m, depth + 1) for m in x]}
    raise HarnessError(f"a {type(x).__name__} has no Canonical_Value form")


# --- Case line and Unit loading -------------------------------------------------------

def parse_case(raw: bytes) -> dict:
    line = raw.split(b"\n", 1)[0].rstrip(b"\r")
    try:
        c = _json.loads(line.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HarnessError("Case line is not valid JSON") from None
    if not isinstance(c, dict) or c.get("v") != PROTOCOL_VERSION:
        raise HarnessError(f"Case line version is not {PROTOCOL_VERSION}")
    unit = c.get("unit")
    if not isinstance(unit, dict) or not isinstance(unit.get("file"), str) or not isinstance(unit.get("symbol"), str):
        raise HarnessError("Case line has no unit.file/unit.symbol")
    if not isinstance(c.get("args"), list) or not isinstance(c.get("mutable"), list) or not isinstance(c.get("env"), dict):
        raise HarnessError("Case line lacks args, mutable or env")
    return c


def _module_name(file: str) -> str:
    rel = file.replace("\\", "/")
    if not rel.endswith(".py"):
        raise HarnessError(f"{file} is not a .py file")
    parts = [p for p in rel[:-3].split("/") if p not in ("", ".")]
    if parts and parts[-1] == "__init__":
        parts.pop()
    if not parts or any(p == ".." or not p.isidentifier() for p in parts):
        raise HarnessError(f"{file} does not name an importable module under the root")
    return ".".join(parts)


def load_unit(root: str, unit: dict):
    name = _module_name(unit["file"])
    sys.path.insert(0, _os.path.abspath(root))
    real_stdout = sys.stdout
    sys.stdout = sys.stderr  # import-time prints are diagnostics, not the Unit's stdout
    try:
        mod = _importlib.import_module(name)
    except Exception as e:
        raise HarnessError(f"cannot import {name} from {root}: {type(e).__name__}: {e}") from None
    finally:
        sys.stdout = real_stdout
    target = mod
    for part in unit["symbol"].split("."):
        if not hasattr(target, part):
            raise HarnessError(f"{unit['file']} has no symbol {unit['symbol']}")
        target = getattr(target, part)
    if not callable(target):
        raise HarnessError(f"{unit['file']}#{unit['symbol']} is not callable")
    return target


def _error(e: BaseException) -> dict:
    """Throw outcome: class name, message and the ancestor class names (MRO, nearest first)."""
    bases = [c.__name__ for c in type(e).__mro__[1:] if c not in (BaseException, object)]
    out = {"kind": type(e).__name__, "message": str(e)}
    if bases:
        out["bases"] = bases[:32]
    return out


# --- one Case ----------------------------------------------------------------------------

def _emit(obs: dict) -> None:
    line = _json.dumps(obs, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    _STDERR.flush()
    _PROTO_OUT.write(line.encode("ascii") + b"\n")
    _PROTO_OUT.flush()


def run(root: str) -> dict:
    c = parse_case(sys.stdin.buffer.read())
    # Pin before the import so module-level clock and random reads are pinned too.
    _pre.apply_pinned(c["env"])
    fn = load_unit(root, c["unit"])
    try:
        args = [decode(a) for a in c["args"]]
    except Unbuildable as e:
        return {"v": PROTOCOL_VERSION, "kind": "unbuildable", "reason": str(e)}

    # Reapply so the random sequence starts at the seed for the call itself.
    _pre.apply_pinned(c["env"])
    cap = _Capture()
    real_stdout = sys.stdout
    sys.stdout = cap
    outcome: dict
    try:
        result = fn(*args)
        if hasattr(result, "__await__") and hasattr(result, "send"):
            import asyncio

            result = asyncio.run(result)
        outcome = {"kind": "return", "value": None, "result": result}
    except BaseException as e:  # noqa: BLE001  (every Unit exception is an outcome)
        outcome = {"kind": "throw", "error": _error(e)}
    finally:
        sys.stdout = real_stdout

    obs: dict = {"v": PROTOCOL_VERSION, "kind": outcome["kind"]}
    if outcome["kind"] == "return":
        obs["value"] = encode(outcome["result"])
    else:
        obs["error"] = outcome["error"]
    obs["stdout"] = cap.text()
    obs["mutated"] = [{"position": m["position"], "value": encode(args[m["position"]])} for m in c["mutable"]]
    if cap.overflow:
        obs["stdoutOverflow"] = True
    return obs


def main() -> None:
    root = sys.argv[1] if len(sys.argv) > 1 else _os.getcwd()
    try:
        obs = run(root)
    except (HarnessError, ValueError) as e:
        _STDERR.write(f"twinport runner: {e}\n")
        _STDERR.flush()
        _os._exit(2)
    _emit(obs)
    # Skip interpreter shutdown: threads or atexit hooks left by the Unit must not
    # delay the exit or write after the Observation line.
    _os._exit(0)


if __name__ == "__main__":
    main()
