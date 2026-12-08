"""Twinport Python Real_Input harvester (task 12.2; Requirement 3.4).

Usage: python twinport_harvest.py <root> <file> <symbol> <max_args>

Reads the project's pytest and unittest files with ``ast`` (nothing is imported or
run) and returns each call to the Unit whose arguments are all literals of a
Canonical_Value type. One JSON line goes to stdout:

  {"cases": [[<Canonical>, ...], ...], "skipped": <n>, "files": [<test file>, ...]}

- Test files: ``test*.py`` and ``*_test.py`` anywhere under ``root`` (test
  directories included; dot dirs, __pycache__, venv, site-packages, node_modules,
  build and dist left out), read in sorted path order, calls in source order.
  "files" lists the test files that call the Unit.
- A call is to the Unit when it names the symbol through an import of the Unit's
  module: ``from pkg.mod import f [as g]``, ``from pkg.mod import *``,
  ``import pkg.mod [as m]`` then ``pkg.mod.f``/``m.f``, ``from pkg import mod`` then
  ``mod.f``. A module matches when it equals the Unit's module or is a dotted
  suffix of it ("mod" and "pkg.mod" both match "src/pkg/mod.py").
- Literals: None, bool, int, float, str, bytes, negative numbers, list, tuple
  (as list), set, dict of literals, ``Decimal("1.5")`` and ``float("nan")``/
  ``float("inf")``/``float("-inf")``.
- A call to the Unit with any other argument, a keyword or ``*``/``**`` argument, or
  more than ``max_args`` arguments is skipped and counted in "skipped". Duplicate
  calls are kept (the Recorder drops them).
"""

from __future__ import annotations

import ast
import base64
import decimal
import json
import math
import os
import sys

sys.dont_write_bytecode = True

SKIP_DIRS = frozenset({"__pycache__", "node_modules", "venv", "env", "site-packages", "build", "dist"})
MAX_DEPTH = 64


class RequestError(Exception):
    pass


class NotLiteral(Exception):
    pass


def module_name(rel: str) -> str:
    norm = rel.replace("\\", "/")
    if not norm.endswith(".py") or norm.startswith("/") or any(p == ".." for p in norm.split("/")):
        raise RequestError(f"{rel} is not a .py path inside the root")
    parts = [p for p in norm[:-3].split("/") if p not in ("", ".")]
    if parts and parts[-1] == "__init__":
        parts.pop()
    if not parts or not all(p.isidentifier() for p in parts):
        raise RequestError(f"{rel} does not name an importable module")
    return ".".join(parts)


def test_files(root: str, own: str) -> list:
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS)
        rel_dir = os.path.relpath(dirpath, root).replace(os.sep, "/")
        for f in filenames:
            if f.endswith(".py") and (f.startswith("test") or f.endswith("_test.py")):
                rel = f if rel_dir == "." else f"{rel_dir}/{f}"
                if rel != own:
                    out.append(rel)
    return sorted(out)


# --- literal values ------------------------------------------------------------------

def dotted(node) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return None if base is None else f"{base}.{node.attr}"
    return None


def literal(node, depth: int = 1):
    """The Python value of a literal argument; raises NotLiteral."""
    if depth > MAX_DEPTH:
        raise NotLiteral("nests too deep")
    if isinstance(node, ast.Constant):
        v = node.value
        if v is None or isinstance(v, (bool, int, float, str, bytes)):
            return v
        raise NotLiteral(f"{type(v).__name__} constant")
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        v = literal(node.operand, depth)
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise NotLiteral("sign on a non-number")
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, (ast.List, ast.Tuple)):
        return [literal(e, depth + 1) for e in node.elts]
    if isinstance(node, ast.Set):
        members = [literal(e, depth + 1) for e in node.elts]
        try:
            return set(members)
        except TypeError:
            raise NotLiteral("unhashable set member") from None
    if isinstance(node, ast.Dict):
        out = {}
        for k, v in zip(node.keys, node.values):
            if k is None:
                raise NotLiteral("** in a dict")
            key = literal(k, depth + 1)
            try:
                out[key] = literal(v, depth + 1)
            except TypeError:
                raise NotLiteral("unhashable dict key") from None
        return out
    if isinstance(node, ast.Call) and not node.keywords and len(node.args) == 1:
        name = dotted(node.func)
        arg = node.args[0]
        if isinstance(arg, ast.Constant) and isinstance(arg.value, str) and not isinstance(arg.value, bool):
            if name in ("Decimal", "decimal.Decimal"):
                try:
                    d = decimal.Decimal(arg.value)
                except decimal.InvalidOperation:
                    raise NotLiteral("bad Decimal text") from None
                if not d.is_finite():
                    raise NotLiteral("non-finite Decimal")
                return d
            if name == "float" and arg.value.strip().lower() in ("nan", "inf", "-inf", "+inf", "infinity", "-infinity"):
                return float(arg.value)
    raise NotLiteral(type(node).__name__)


def float_text(f: float) -> str:
    if math.isnan(f):
        return "nan"
    if math.isinf(f):
        return "inf" if f > 0 else "-inf"
    return repr(f)


def encode(x) -> dict:
    if x is None:
        return {"t": "null"}
    if isinstance(x, bool):
        return {"t": "bool", "v": x}
    if isinstance(x, int):
        return {"t": "int", "v": str(x)}
    if isinstance(x, float):
        return {"t": "float", "v": float_text(x)}
    if isinstance(x, str):
        return {"t": "str", "v": x}
    if isinstance(x, bytes):
        return {"t": "bytes", "v": base64.b64encode(x).decode("ascii")}
    if isinstance(x, decimal.Decimal):
        return {"t": "decimal", "v": format(x, "f")}
    if isinstance(x, list):
        return {"t": "list", "v": [encode(m) for m in x]}
    if isinstance(x, set):
        return {"t": "set", "v": [encode(m) for m in x]}
    if isinstance(x, dict):
        return {"t": "map", "v": [[encode(k), encode(v)] for k, v in x.items()]}
    raise NotLiteral(type(x).__name__)


# --- calls to the Unit ---------------------------------------------------------------------

def matches(unit_module: str, imported: str) -> bool:
    return bool(imported) and (unit_module == imported or unit_module.endswith("." + imported))


def bindings(tree: ast.Module, unit_module: str, symbol: str):
    """Local names bound to the Unit, and dotted prefixes bound to its module."""
    names, prefixes = set(), set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            for alias in node.names:
                if matches(unit_module, mod):
                    if alias.name == "*":
                        names.add(symbol)
                    elif alias.name == symbol:
                        names.add(alias.asname or symbol)
                full = f"{mod}.{alias.name}" if mod else alias.name
                if alias.name != "*" and matches(unit_module, full):
                    prefixes.add(alias.asname or alias.name)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if matches(unit_module, alias.name):
                    prefixes.add(alias.asname or alias.name)
    return names, prefixes


def is_unit_call(node: ast.Call, symbol: str, names: set, prefixes: set) -> bool:
    if isinstance(node.func, ast.Name):
        return node.func.id in names
    name = dotted(node.func)
    if name is None or not name.endswith("." + symbol):
        return False
    return name[: -len(symbol) - 1] in prefixes


def harvest(root: str, rel: str, symbol: str, max_args: int) -> dict:
    unit_module = module_name(rel)
    own = rel.replace("\\", "/")
    cases, skipped, files = [], 0, []
    for test in test_files(root, own):
        path = os.path.join(root, *test.split("/"))
        try:
            with open(path, "rb") as fh:
                tree = ast.parse(fh.read(), filename=path)
        except (SyntaxError, ValueError, OSError) as e:
            sys.stderr.write(f"twinport harvest: skipped {test}: {type(e).__name__}: {e}\n")
            continue
        names, prefixes = bindings(tree, unit_module, symbol)
        if not names and not prefixes:
            continue
        calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and is_unit_call(n, symbol, names, prefixes)]
        if not calls:
            continue
        files.append(test)
        calls.sort(key=lambda n: (n.lineno, n.col_offset))
        for call in calls:
            if call.keywords or len(call.args) > max_args or any(isinstance(a, ast.Starred) for a in call.args):
                skipped += 1
                continue
            try:
                cases.append([encode(literal(a)) for a in call.args])
            except NotLiteral:
                skipped += 1
    return {"cases": cases, "skipped": skipped, "files": files}


def main(argv: list) -> int:
    try:
        if len(argv) != 5:
            raise RequestError("usage: twinport_harvest.py <root> <file> <symbol> <max_args>")
        try:
            max_args = int(argv[4])
        except ValueError:
            raise RequestError("max_args must be an integer") from None
        out = harvest(os.path.abspath(argv[1]), argv[2], argv[3], max_args)
    except (RequestError, OSError) as e:
        sys.stderr.write(f"twinport harvest: {e}\n")
        return 2
    sys.stdout.write(json.dumps(out, ensure_ascii=True, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
