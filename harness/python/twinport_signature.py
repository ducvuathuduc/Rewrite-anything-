"""Twinport Python signature reader: Units and Unit_Signatures from source text (task 12.2; Requirement 2.1).

Usage:
  python twinport_signature.py discover <root>
  python twinport_signature.py signature <root> <file> <symbol>

Nothing is imported or executed: every answer comes from ``ast`` over the file
text, so the checkout is read only. One JSON line goes to stdout; a problem with
the request (bad path, missing symbol, syntax error) goes to stderr with exit 2.

discover  -> [{"file": "pkg/mod.py", "symbol": "f"}, ...]
  Top-level ``def``/``async def`` whose name does not start with "_", in files
  whose path is an importable module under ``root`` (the runner imports
  "pkg/mod.py" as ``pkg.mod``). Test files (test*.py, *_test.py, conftest.py),
  test directories and tool directories (dot dirs, __pycache__, venv,
  site-packages, node_modules, build, dist) are left out. Sorted by file, then
  source order.

signature -> {"unit": {...}, "params": [{"name", "type", "annotation", "mutable"?}],
              "returns": <type>, "untyped": [names], "unsupported": [{"name", "annotation", "reason"}]}
  Type hints map to Canonical_Value types:
    int -> int; float -> float; bool -> bool; str -> str; bytes, bytearray -> bytes;
    Decimal -> decimal; datetime -> datetime; None -> null;
    list[X], List, Sequence, MutableSequence, tuple[X, ...] -> list of X
      (tuple[A, B] -> list of A | B); dict[K, V], Dict, Mapping, MutableMapping -> map;
    set[X], Set, frozenset, FrozenSet, AbstractSet, MutableSet -> set;
    Optional[X] -> X | null; Union[A, B] and A | B -> union; quoted hints are parsed.
  A parameter (or the return) with no hint, or the hint Any/object, gets the type
  ANY = null | bool | int | float | str and its name is listed in "untyped"
  ("<return>" for the return). A bare container (list, dict, set) holds ANY.
  A hint with no Canonical_Value form (a class, Callable, date, Literal ...) and a
  parameter the runner cannot pass positionally (*args, **kwargs, a keyword-only
  parameter without a default) are listed in "unsupported" with the reason.
  A container parameter is marked "mutable" when the body changes it in place
  (a mutating method call such as append/update/add, an item assignment or
  deletion, or ``+=`` on it), so its post-call state is recorded (Requirement 36.1).
"""

from __future__ import annotations

import ast
import json
import os
import sys

sys.dont_write_bytecode = True

SKIP_DIRS = frozenset({
    "__pycache__", "node_modules", "venv", "env", "site-packages", "build", "dist",
    "test", "tests", "testing",
})

SCALARS = {
    "int": "int",
    "float": "float",
    "bool": "bool",
    "str": "str",
    "bytes": "bytes",
    "bytearray": "bytes",
    "Decimal": "decimal",
    "datetime": "datetime",
    "None": "null",
    "NoneType": "null",
}
ANY_NAMES = frozenset({"Any", "object"})
LIST_NAMES = frozenset({"list", "List", "Sequence", "MutableSequence"})
TUPLE_NAMES = frozenset({"tuple", "Tuple"})
MAP_NAMES = frozenset({"dict", "Dict", "Mapping", "MutableMapping"})
SET_NAMES = frozenset({"set", "Set", "frozenset", "FrozenSet", "AbstractSet", "MutableSet"})

ANY = {"t": "union", "of": [{"t": "null"}, {"t": "bool"}, {"t": "int"}, {"t": "float"}, {"t": "str"}]}

MUTATORS = frozenset({
    "append", "extend", "insert", "remove", "pop", "clear", "sort", "reverse",
    "add", "discard", "update", "setdefault", "popitem",
    "difference_update", "intersection_update", "symmetric_difference_update",
})


class RequestError(Exception):
    pass


class Unsupported(Exception):
    pass


# --- paths ---------------------------------------------------------------------------

def is_test_file(name: str) -> bool:
    return name.endswith(".py") and (name.startswith("test") or name.endswith("_test.py") or name == "conftest.py")


def module_parts(rel: str):
    """Module path parts of a root-relative .py path, or None when it is not importable."""
    if not rel.endswith(".py"):
        return None
    parts = [p for p in rel[:-3].split("/") if p not in ("", ".")]
    if parts and parts[-1] == "__init__":
        parts.pop()
    if not parts or any(p == ".." or not p.isidentifier() for p in parts):
        return None
    return parts


def walk_py(root: str, skip_dirs: frozenset):
    """Root-relative paths ("/" separators) of .py files, sorted, skipping tool directories."""
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in skip_dirs)
        rel_dir = os.path.relpath(dirpath, root).replace(os.sep, "/")
        for f in sorted(filenames):
            if f.endswith(".py"):
                out.append(f if rel_dir == "." else f"{rel_dir}/{f}")
    return sorted(out)


def resolve_file(root: str, rel: str) -> str:
    norm = rel.replace("\\", "/")
    if os.path.isabs(rel) or norm.startswith("/") or any(p == ".." for p in norm.split("/")):
        raise RequestError(f"{rel} is not a path inside the root")
    path = os.path.join(root, *norm.split("/"))
    if not os.path.isfile(path):
        raise RequestError(f"{rel} does not exist under {root}")
    return path


def parse_file(path: str) -> ast.Module:
    with open(path, "rb") as fh:
        data = fh.read()
    return ast.parse(data, filename=path)


# --- discover ----------------------------------------------------------------------------

def discover(root: str) -> list:
    units = []
    for rel in walk_py(root, SKIP_DIRS):
        name = rel.rsplit("/", 1)[-1]
        if is_test_file(name) or name in ("setup.py", "__main__.py") or module_parts(rel) is None:
            continue
        try:
            tree = parse_file(os.path.join(root, *rel.split("/")))
        except (SyntaxError, ValueError, OSError) as e:
            sys.stderr.write(f"twinport signature: skipped {rel}: {type(e).__name__}: {e}\n")
            continue
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
                units.append({"file": rel, "symbol": node.name})
    return units


# --- type hints ---------------------------------------------------------------------------

def dotted(node) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return None if base is None else f"{base}.{node.attr}"
    return None


def union(members: list) -> dict:
    flat = []
    for m in members:
        flat.extend(m["of"] if m["t"] == "union" else [m])
    seen, out = set(), []
    for m in flat:
        key = json.dumps(m, sort_keys=True)
        if key not in seen:
            seen.add(key)
            out.append(m)
    return out[0] if len(out) == 1 else {"t": "union", "of": out}


def subscript_args(node: ast.Subscript) -> list:
    s = node.slice
    if isinstance(s, ast.Index):  # Python 3.8
        s = s.value  # type: ignore[attr-defined]
    return list(s.elts) if isinstance(s, ast.Tuple) else [s]


def convert(node, untyped: list, name: str) -> dict:
    """The Canonical type of a hint; raises Unsupported with the reason."""
    if node is None:
        untyped.append(name)
        return ANY
    if isinstance(node, ast.Constant):
        if node.value is None:
            return {"t": "null"}
        if isinstance(node.value, str):
            try:
                inner = ast.parse(node.value, mode="eval").body
            except SyntaxError:
                raise Unsupported(f"the quoted hint {node.value!r} does not parse") from None
            return convert(inner, untyped, name)
        raise Unsupported("a constant is not a type")
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return union([convert(node.left, untyped, name), convert(node.right, untyped, name)])
    if isinstance(node, ast.Subscript):
        base = dotted(node.value)
        last = base.rsplit(".", 1)[-1] if base else None
        args = subscript_args(node)
        if last == "Optional" and len(args) == 1:
            return union([convert(args[0], untyped, name), {"t": "null"}])
        if last == "Union":
            return union([convert(a, untyped, name) for a in args])
        if last in LIST_NAMES and len(args) == 1:
            return {"t": "list", "of": convert(args[0], untyped, name)}
        if last in TUPLE_NAMES:
            if len(args) == 2 and isinstance(args[1], ast.Constant) and args[1].value is Ellipsis:
                return {"t": "list", "of": convert(args[0], untyped, name)}
            if len(args) == 1 and isinstance(args[0], ast.Tuple) and not args[0].elts:
                return {"t": "list", "of": ANY}
            return {"t": "list", "of": union([convert(a, untyped, name) for a in args])}
        if last in SET_NAMES and len(args) == 1:
            return {"t": "set", "of": convert(args[0], untyped, name)}
        if last in MAP_NAMES and len(args) == 2:
            return {"t": "map", "key": convert(args[0], untyped, name), "value": convert(args[1], untyped, name)}
        raise Unsupported(f"{ast.unparse(node)} has no Canonical_Value type")
    base = dotted(node)
    if base is None:
        raise Unsupported(f"{ast.unparse(node)} has no Canonical_Value type")
    last = base.rsplit(".", 1)[-1]
    if last in SCALARS and (last != "datetime" or base in ("datetime", "datetime.datetime", "dt.datetime")):
        return {"t": SCALARS[last]}
    if last in ANY_NAMES:
        untyped.append(name)
        return ANY
    if last in LIST_NAMES or last in TUPLE_NAMES:
        return {"t": "list", "of": ANY}
    if last in SET_NAMES:
        return {"t": "set", "of": ANY}
    if last in MAP_NAMES:
        return {"t": "map", "key": ANY, "value": ANY}
    raise Unsupported(f"{base} has no Canonical_Value type")


def is_container(t: dict) -> bool:
    if t["t"] == "union":
        return any(is_container(m) for m in t["of"])
    return t["t"] in ("list", "set", "map")


def mutated_names(fn) -> set:
    """Parameter names the body changes in place."""
    out = set()

    def target_name(node) -> str | None:
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
            return node.value.id
        return None

    for node in ast.walk(fn):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
            if node.func.attr in MUTATORS:
                out.add(node.func.value.id)
        elif isinstance(node, (ast.Assign, ast.Delete)):
            for t in node.targets:
                n = target_name(t)
                if n:
                    out.add(n)
        elif isinstance(node, ast.AugAssign):
            n = target_name(node.target) or (node.target.id if isinstance(node.target, ast.Name) else None)
            if n:
                out.add(n)
        elif isinstance(node, ast.AnnAssign):
            n = target_name(node.target)
            if n:
                out.add(n)
    return out


def signature(root: str, rel: str, symbol: str) -> dict:
    path = resolve_file(root, rel)
    if module_parts(rel.replace("\\", "/")) is None:
        raise RequestError(f"{rel} does not name an importable module under the root")
    try:
        tree = parse_file(path)
    except SyntaxError as e:
        raise RequestError(f"{rel} does not parse: {e}") from None
    fn = next(
        (n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == symbol),
        None,
    )
    if fn is None:
        raise RequestError(f"{rel} has no top-level function {symbol}")

    untyped: list = []
    unsupported: list = []
    params: list = []
    a = fn.args
    positional = list(getattr(a, "posonlyargs", [])) + list(a.args)
    changed = mutated_names(fn)
    for p in positional:
        hint = ast.unparse(p.annotation) if p.annotation is not None else None
        try:
            t = convert(p.annotation, untyped, p.arg)
        except Unsupported as e:
            unsupported.append({"name": p.arg, "annotation": hint, "reason": str(e)})
            continue
        entry = {"name": p.arg, "type": t, "annotation": hint}
        if is_container(t) and p.arg in changed:
            entry["mutable"] = True
        params.append(entry)
    if a.vararg is not None:
        unsupported.append({"name": a.vararg.arg, "annotation": None, "reason": "*args parameters are not supported"})
    if a.kwarg is not None:
        unsupported.append({"name": a.kwarg.arg, "annotation": None, "reason": "**kwargs parameters are not supported"})
    for p, default in zip(a.kwonlyargs, a.kw_defaults):
        if default is None:
            unsupported.append({
                "name": p.arg, "annotation": None,
                "reason": "a keyword-only parameter without a default cannot be passed positionally",
            })
    try:
        returns = convert(fn.returns, untyped, "<return>")
    except Unsupported as e:
        unsupported.append({"name": "<return>", "annotation": ast.unparse(fn.returns), "reason": str(e)})
        returns = ANY
    return {
        "unit": {"file": rel.replace("\\", "/"), "symbol": symbol},
        "params": params,
        "returns": returns,
        "untyped": untyped,
        "unsupported": unsupported,
    }


def main(argv: list) -> int:
    try:
        if len(argv) == 3 and argv[1] == "discover":
            out = discover(os.path.abspath(argv[2]))
        elif len(argv) == 5 and argv[1] == "signature":
            out = signature(os.path.abspath(argv[2]), argv[3], argv[4])
        else:
            raise RequestError("usage: twinport_signature.py discover <root> | signature <root> <file> <symbol>")
    except (RequestError, OSError, ValueError) as e:
        sys.stderr.write(f"twinport signature: {e}\n")
        return 2
    sys.stdout.write(json.dumps(out, ensure_ascii=True, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
