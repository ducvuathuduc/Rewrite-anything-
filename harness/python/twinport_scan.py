"""Twinport Nondeterminism_Signal scanner for Python Units (task 12.4; Requirements 6.5, 10.4).

Static only: every file is read with ``ast.parse``; no scanned code is imported or run.

Protocol: one JSON object on stdin, ``{"repoRoot": "...", "file": "pkg/mod.py", "symbol": "fn"}``
(``file`` relative to ``repoRoot``; ``symbol`` a top-level function, class or variable, or
``Class.method``). One JSON object on stdout: ``{"ok": true, "signals": [...]}`` with each
signal ``{"kind", "file", "line", "source"}`` (``line`` 1-based, ``file`` relative with "/"),
exit 0; or ``{"ok": false, "error": "..."}``, exit 2. The same three values may be given as
command-line arguments instead of stdin.

Scope: the scan starts at the Unit and follows names whose definition is in the repo: module
functions and classes, module-level variables (their assigned values), names imported from repo
modules (absolute imports resolved from ``repoRoot`` or ``repoRoot/src``, relative imports from
the importing file), ``Module.name`` and ``Class.method`` attributes, and ``self.x``/``cls.x``
methods of the enclosing class and its repo base classes. A reached class contributes its bases,
its class-body statements and ``__init__``, ``__new__`` and ``__post_init__``. Methods called on
other objects are not resolved.

What the preamble pins, and so is NOT a signal: ``time.time``/``time_ns``, ``datetime.now``/
``today``/``utcnow``, ``date.today``, the module-level ``random`` functions, the TZ zone and the
``locale.setlocale(LC_ALL)`` locale.

Heuristics, chosen to keep false positives low:

- A name counts as a module member only through an import alias that is not shadowed by a local
  assignment or parameter of the scanned function. Values copied into variables are not tracked.
- thread: threading, _thread, multiprocessing, concurrent.futures, subprocess, os.fork/forkpty/
  system/popen/spawn*/exec*/posix_spawn*, pty.spawn, asyncio.to_thread, asyncio subprocesses,
  and ``run_in_executor`` on any receiver.
- unawaited-async: asyncio.create_task/ensure_future/run_coroutine_threadsafe, the methods
  ``create_task``, ``ensure_future``, ``call_soon``, ``call_soon_threadsafe``, ``call_later`` and
  ``call_at`` on any receiver, and a bare expression statement calling a repo ``async def`` or
  asyncio.sleep/gather/wait/wait_for (the coroutine is created and dropped).
- network: socket, ssl, socketserver, http.client, http.server, urllib.request, urllib2, urllib3,
  requests, httpx, aiohttp, ftplib, smtplib, poplib, imaplib, nntplib, telnetlib, xmlrpc,
  websocket(s), grpc, paramiko, asyncio.open_connection/start_server (and unix forms).
  ``urllib.parse`` is not network.
- fs-write: ``open``/``io.open``/``codecs.open`` (and the ``.open`` method) whose mode is not a
  literal, or contains w, a, x or +; ``os.open`` unless its flags are ``os.O_RDONLY``; the os and
  shutil write, delete, rename, link and permission functions; tempfile; logging.FileHandler and
  logging.handlers; the methods ``write_text``, ``write_bytes``, ``touch``, ``symlink_to``,
  ``hardlink_to``, ``mkdir``, ``rmdir`` and ``unlink`` on any receiver.
- random: os.urandom/getrandom, secrets, random.SystemRandom, ``random.Random()`` without a seed,
  uuid.uuid1/uuid4, numpy.random generators built without a seed and the numpy global random
  functions (``random.seed`` does not seed them).
- clock: time.process_time/thread_time/clock_gettime (and ``_ns`` forms), os.times,
  resource.getrusage; time.monotonic/perf_counter (and ``_ns``) when used for logic, which the
  preamble's constant 0 would change: the call sits in a comparison, an if/while/assert/ternary
  test, or a return/yield value, or is assigned to a name that flows (through assignments) into
  one of those. A pure timing value that is only logged is not flagged.
- locale: ``locale.setlocale`` with a new value, locale.getdefaultlocale/resetlocale (read the
  host's LANG/LC_*), time.tzset, reads or writes of LANG, LANGUAGE or LC_* through os.environ/
  os.getenv/os.putenv/os.unsetenv, writes of TZ, a ZoneInfo/pytz.timezone/dateutil gettz zone
  passed through (not a string literal), and locale-dependent parsing: locale.atof/atoi/delocalize
  and ``strptime`` (module function or method) whose format is not a literal or contains %a, %A,
  %b, %B, %c, %p, %x or %X. Those tables come from the host C library (glibc, musl and the Windows
  CRT differ), which the pinned locale name does not fix. Formatting with ``strftime`` is left to
  the parity check.
"""

from __future__ import annotations

import ast
import json
import os
import sys
from typing import Dict, List, Optional, Set, Tuple

THREAD = [
    "threading", "_thread", "multiprocessing", "concurrent.futures", "subprocess",
    "os.fork", "os.forkpty", "os.system", "os.popen", "os.posix_spawn", "os.posix_spawnp",
    "os.spawn*", "os.exec*", "pty.spawn", "asyncio.to_thread",
    "asyncio.create_subprocess_exec", "asyncio.create_subprocess_shell",
    "asyncio.run_coroutine_threadsafe",
]
UNAWAITED = ["asyncio.create_task", "asyncio.ensure_future"]
NETWORK = [
    "socket", "ssl", "socketserver", "http.client", "http.server", "urllib.request",
    "urllib.urlopen", "urllib2", "urllib3", "requests", "httpx", "aiohttp", "ftplib", "smtplib",
    "poplib", "imaplib", "nntplib", "telnetlib", "xmlrpc", "websocket", "websockets", "grpc",
    "paramiko", "asyncio.open_connection", "asyncio.start_server",
    "asyncio.open_unix_connection", "asyncio.start_unix_server",
]
FS_WRITE = [
    "os.remove", "os.unlink", "os.rename", "os.renames", "os.replace", "os.mkdir", "os.makedirs",
    "os.rmdir", "os.removedirs", "os.chmod", "os.lchmod", "os.fchmod", "os.chown", "os.lchown",
    "os.fchown", "os.symlink", "os.link", "os.truncate", "os.ftruncate", "os.write", "os.writev",
    "os.pwrite", "os.utime", "os.mkfifo", "os.mknod", "os.sendfile",
    "shutil.copy", "shutil.copy2", "shutil.copyfile", "shutil.copytree", "shutil.move",
    "shutil.rmtree", "shutil.make_archive", "shutil.unpack_archive", "shutil.chown",
    "shutil.copymode", "shutil.copystat", "tempfile", "logging.FileHandler", "logging.handlers",
]
RANDOM = ["os.urandom", "os.getrandom", "secrets", "random.SystemRandom", "uuid.uuid1", "uuid.uuid4"]
CLOCK = [
    "time.process_time", "time.process_time_ns", "time.thread_time", "time.thread_time_ns",
    "time.clock_gettime", "time.clock_gettime_ns", "time.clock", "os.times", "resource.getrusage",
]
LOGIC_CLOCKS = {"time.monotonic", "time.monotonic_ns", "time.perf_counter", "time.perf_counter_ns"}
LOCALE_READERS = ["locale.getdefaultlocale", "locale.resetlocale", "time.tzset"]
LOCALE_PARSERS = ["locale.atof", "locale.atoi", "locale.delocalize"]
ZONE_CTORS = {"zoneinfo.ZoneInfo", "pytz.timezone", "dateutil.tz.gettz", "dateutil.tz.tz.gettz"}
OPEN_FUNCS = {"open", "io.open", "codecs.open"}
NUMPY_GENERATORS = {"default_rng", "RandomState", "Generator", "SeedSequence", "PCG64", "MT19937", "Philox", "SFC64"}
NUMPY_NOT_RANDOM = {"seed", "get_state", "set_state", "BitGenerator"}
ENV_FUNCS = {"os.environ.get": False, "os.getenv": False, "os.environ.setdefault": True,
             "os.environ.pop": True, "os.putenv": True, "os.unsetenv": True}
ASYNC_SCHEDULE_METHODS = {"create_task", "ensure_future", "call_soon", "call_soon_threadsafe", "call_later", "call_at"}
FS_WRITE_METHODS = {"write_text", "write_bytes", "touch", "symlink_to", "hardlink_to", "mkdir", "rmdir", "unlink"}
DROPPED_ASYNCIO = {"asyncio.sleep", "asyncio.gather", "asyncio.wait", "asyncio.wait_for"}
LOCALE_DIRECTIVES = ("%a", "%A", "%b", "%B", "%c", "%p", "%x", "%X")
MAX_ITEMS = 5000


class ScanError(Exception):
    pass


def matches(q: str, patterns) -> bool:
    for p in patterns:
        if p.endswith("*"):
            if q.startswith(p[:-1]):
                return True
        elif q == p or q.startswith(p + "."):
            return True
    return False


def str_const(node) -> Optional[str]:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def is_none(node) -> bool:
    return isinstance(node, ast.Constant) and node.value is None


def arg_at(call: ast.Call, index: int, keyword: str):
    if len(call.args) > index and not isinstance(call.args[index], ast.Starred):
        return call.args[index]
    for kw in call.keywords:
        if kw.arg == keyword:
            return kw.value
    return None


def env_var_signal(name: str, write: bool) -> bool:
    if name in ("LANG", "LANGUAGE") or name.startswith("LC_"):
        return True
    return name == "TZ" and write


class Module:
    def __init__(self, rel: str, dotted: str, is_package: bool, tree: ast.Module):
        self.rel = rel
        self.dotted = dotted
        self.is_package = is_package
        self.tree = tree
        self.aliases: Dict[str, str] = {}
        self.defs: Dict[str, ast.AST] = {}
        self.assigns: Dict[str, List[ast.AST]] = {}
        for st in tree.body:
            if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                self.defs[st.name] = st
            elif isinstance(st, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
                targets = st.targets if isinstance(st, ast.Assign) else [st.target]
                value = st.value
                if value is None:
                    continue
                for t in targets:
                    for n in ast.walk(t):
                        if isinstance(n, ast.Name):
                            self.assigns.setdefault(n.id, []).append(value)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for a in node.names:
                    if a.asname:
                        self.aliases[a.asname] = a.name
                    else:
                        head = a.name.split(".")[0]
                        self.aliases[head] = head
            elif isinstance(node, ast.ImportFrom):
                base = self.resolve_from(node.module, node.level)
                if base is None:
                    continue
                for a in node.names:
                    if a.name == "*":
                        continue
                    self.aliases[a.asname or a.name] = f"{base}.{a.name}" if base else a.name

    def resolve_from(self, module: Optional[str], level: int) -> Optional[str]:
        if level == 0:
            return module or ""
        parts = self.dotted.split(".") if self.dotted else []
        if not self.is_package:
            parts = parts[:-1]
        up = level - 1
        if up > len(parts):
            return None
        parts = parts[: len(parts) - up]
        if module:
            parts = parts + module.split(".")
        return ".".join(parts)


class Scanner:
    def __init__(self, repo_root: str):
        self.root = os.path.realpath(repo_root)
        self.search_roots = [self.root]
        src = os.path.join(self.root, "src")
        if os.path.isdir(src):
            self.search_roots.append(src)
        self.modules_by_path: Dict[str, Module] = {}
        self.modules_by_name: Dict[str, Optional[Module]] = {}
        self.signals: List[dict] = []
        self.visited: Set[int] = set()
        self.queue: List[Tuple[Module, ast.AST, Optional[ast.ClassDef]]] = []

    # ---- modules -------------------------------------------------------------------------
    def load(self, path: str) -> Module:
        path = os.path.realpath(path)
        mod = self.modules_by_path.get(path)
        if mod is not None:
            return mod
        rel = os.path.relpath(path, self.root).replace(os.sep, "/")
        sroot = max((r for r in self.search_roots if path.startswith(r + os.sep)), key=len, default=self.root)
        drel = os.path.relpath(path, sroot).replace(os.sep, "/")
        is_package = drel.endswith("/__init__.py") or drel == "__init__.py"
        dotted = drel[: -len("/__init__.py")] if is_package else drel[:-3]
        dotted = "" if dotted == "__init__.py" else dotted.replace("/", ".")
        with open(path, "rb") as fh:
            source = fh.read()
        try:
            tree = ast.parse(source, filename=rel)
        except SyntaxError as e:
            raise ScanError(f"cannot parse {rel}: {e.msg} (line {e.lineno})")
        mod = Module(rel, dotted, is_package, tree)
        self.modules_by_path[path] = mod
        return mod

    def module_named(self, dotted: str) -> Optional[Module]:
        if dotted in self.modules_by_name:
            return self.modules_by_name[dotted]
        found = None
        if dotted:
            rel = dotted.replace(".", os.sep)
            for r in self.search_roots:
                for cand in (os.path.join(r, rel + ".py"), os.path.join(r, rel, "__init__.py")):
                    if os.path.isfile(cand) and "node_modules" not in cand.split(os.sep):
                        try:
                            found = self.load(cand)
                        except ScanError:
                            found = None
                        break
                if found is not None:
                    break
        self.modules_by_name[dotted] = found
        return found

    def resolve_qualified(self, q: str):
        """A dotted name -> (module, definition-or-values, class) inside the repo, or None."""
        parts = q.split(".")
        for i in range(len(parts) - 1, 0, -1):
            mod = self.module_named(".".join(parts[:i]))
            if mod is None:
                continue
            rest = parts[i:]
            return self.member(mod, rest)
        return None

    def member(self, mod: Module, rest: List[str]):
        name = rest[0]
        if name in mod.defs:
            d = mod.defs[name]
            if len(rest) == 1:
                return (mod, d, None)
            if isinstance(d, ast.ClassDef) and len(rest) == 2:
                m = self.find_method(mod, d, rest[1], 0)
                if m is not None:
                    return m
            return None
        if name in mod.assigns and len(rest) == 1:
            return (mod, mod.assigns[name], None)
        if name in mod.aliases and mod.aliases[name] != name:
            return self.resolve_qualified(".".join([mod.aliases[name]] + rest[1:]))
        sub = self.module_named(f"{mod.dotted}.{name}" if mod.dotted else name)
        if sub is not None and len(rest) > 1:
            return self.member(sub, rest[1:])
        return None

    def find_method(self, mod: Module, cls: ast.ClassDef, name: str, depth: int):
        for st in cls.body:
            if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)) and st.name == name:
                return (mod, st, cls)
        if depth > 8:
            return None
        for base in cls.bases:
            hit = self.resolve_expr(mod, base, set())
            if hit is not None and isinstance(hit[1], ast.ClassDef):
                found = self.find_method(hit[0], hit[1], name, depth + 1)
                if found is not None:
                    return found
        return None

    def resolve_expr(self, mod: Module, expr, local: Set[str]):
        if isinstance(expr, ast.Name):
            if expr.id in local:
                return None
            if expr.id in mod.defs:
                return (mod, mod.defs[expr.id], None)
            if expr.id in mod.assigns:
                return (mod, mod.assigns[expr.id], None)
            if expr.id in mod.aliases:
                return self.resolve_qualified(mod.aliases[expr.id])
            return None
        if isinstance(expr, ast.Attribute):
            chain = []
            cur = expr
            while isinstance(cur, ast.Attribute):
                chain.append(cur.attr)
                cur = cur.value
            if not isinstance(cur, ast.Name) or cur.id in local:
                return None
            chain.reverse()
            if cur.id in mod.defs:
                return self.member(mod, [cur.id] + chain)
            if cur.id in mod.aliases:
                return self.resolve_qualified(".".join([mod.aliases[cur.id]] + chain))
        return None

    # ---- queue ---------------------------------------------------------------------------
    def enqueue(self, hit) -> None:
        if hit is None:
            return
        mod, target, cls = hit
        for node in (target if isinstance(target, list) else [target]):
            if id(node) not in self.visited:
                self.queue.append((mod, node, cls))

    def run(self, rel_file: str, symbol: str) -> List[dict]:
        path = os.path.join(self.root, rel_file)
        if not os.path.isfile(path):
            raise ScanError(f"unit file not found: {rel_file}")
        mod = self.load(path)
        start = self.member(mod, symbol.split("."))
        if start is None or start[0] is not mod:
            raise ScanError(f"unit symbol not found: {symbol} in {rel_file}")
        self.enqueue(start)
        while self.queue:
            mod, node, cls = self.queue.pop(0)
            if id(node) in self.visited:
                continue
            self.visited.add(id(node))
            if len(self.visited) > MAX_ITEMS:
                raise ScanError(f"scan followed more than {MAX_ITEMS} definitions")
            self.scan_item(mod, node, cls)
        seen = set()
        out = []
        for s in sorted(self.signals, key=lambda s: (s["file"], s["line"], s["kind"], s["source"])):
            key = (s["file"], s["line"], s["kind"], s["source"])
            if key not in seen:
                seen.add(key)
                out.append(s)
        return out

    def scan_item(self, mod: Module, node: ast.AST, cls: Optional[ast.ClassDef]) -> None:
        if isinstance(node, ast.ClassDef):
            roots: List[ast.AST] = list(node.bases)
            for st in node.body:
                if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    if st.name in ("__init__", "__new__", "__post_init__"):
                        self.enqueue((mod, st, node))
                elif not isinstance(st, ast.ClassDef):
                    roots.append(st)
            for r in roots:
                FunctionScan(self, mod, node, None, r).run()
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            FunctionScan(self, mod, cls, node, node).run()
        else:
            FunctionScan(self, mod, cls, None, node).run()

    def add(self, mod: Module, node: ast.AST, kind: str, source: str) -> None:
        self.signals.append({"kind": kind, "file": mod.rel, "line": getattr(node, "lineno", 1), "source": source})


class FunctionScan:
    """Scans one function body (or one module-level value) for signals and references."""

    def __init__(self, sc: Scanner, mod: Module, cls: Optional[ast.ClassDef], func, root: ast.AST):
        self.sc, self.mod, self.cls, self.func, self.root = sc, mod, cls, func, root
        self.parents: Dict[int, ast.AST] = {}
        self.local: Set[str] = set()
        self.self_name: Optional[str] = None
        if func is not None and not isinstance(func, ast.Lambda):
            a = func.args
            params = list(getattr(a, "posonlyargs", [])) + list(a.args) + list(a.kwonlyargs)
            params += [p for p in (a.vararg, a.kwarg) if p is not None]
            self.local.update(p.arg for p in params)
            if cls is not None and params:
                self.self_name = params[0].arg
            body_nodes: List[ast.AST] = list(func.body)
        elif isinstance(func, ast.Lambda):
            self.local.update(p.arg for p in func.args.args)
            body_nodes = [func.body]
        else:
            body_nodes = [root]
        self.body = body_nodes
        declared_global: Set[str] = set()
        import_names: Set[str] = set()
        if func is not None:
            for b in body_nodes:
                for n in ast.walk(b):
                    if isinstance(n, (ast.Global, ast.Nonlocal)):
                        declared_global.update(n.names)
                    elif isinstance(n, (ast.Import, ast.ImportFrom)):
                        for al in n.names:
                            import_names.add((al.asname or al.name).split(".")[0])
                    elif isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
                        self.local.add(n.id)
                    elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        self.local.add(n.name)
                    elif isinstance(n, ast.arg):
                        self.local.add(n.arg)
        self.local -= declared_global
        self.local -= import_names
        self.logic_names = self.compute_logic_names()

    # ---- helpers -------------------------------------------------------------------------
    def qual(self, node) -> Optional[str]:
        if isinstance(node, ast.Name):
            if node.id in self.local:
                return None
            if node.id in self.mod.aliases:
                return self.mod.aliases[node.id]
            if node.id in self.mod.defs or node.id in self.mod.assigns:
                return None
            return node.id
        if isinstance(node, ast.Attribute):
            base = self.qual(node.value)
            return None if base is None else f"{base}.{node.attr}"
        return None

    def walk(self):
        stack = [(b, None) for b in reversed(self.body)]
        while stack:
            node, parent = stack.pop()
            if parent is not None:
                self.parents[id(node)] = parent
            yield node
            children = list(ast.iter_child_nodes(node))
            for c in reversed(children):
                stack.append((c, node))

    def compute_logic_names(self) -> Set[str]:
        logic: Set[str] = set()
        assigns: List[Tuple[Set[str], ast.AST]] = []
        for b in self.body:
            for n in ast.walk(b):
                exprs = []
                if isinstance(n, ast.Compare):
                    exprs = [n]
                elif isinstance(n, (ast.If, ast.While, ast.IfExp, ast.Assert)):
                    exprs = [n.test]
                elif isinstance(n, (ast.Return, ast.Yield, ast.YieldFrom)) and n.value is not None:
                    exprs = [n.value]
                for e in exprs:
                    logic.update(x.id for x in ast.walk(e) if isinstance(x, ast.Name))
                if isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)) and n.value is not None:
                    targets = n.targets if isinstance(n, ast.Assign) else [n.target]
                    names = {x.id for t in targets for x in ast.walk(t) if isinstance(x, ast.Name)}
                    assigns.append((names, n.value))
        changed = True
        while changed:
            changed = False
            for names, value in assigns:
                if names & logic:
                    for x in ast.walk(value):
                        if isinstance(x, ast.Name) and x.id not in logic:
                            logic.add(x.id)
                            changed = True
        return logic

    def used_for_logic(self, call: ast.Call) -> bool:
        cur: ast.AST = call
        while True:
            parent = self.parents.get(id(cur))
            if parent is None:
                return False
            if isinstance(parent, ast.Compare):
                return True
            if isinstance(parent, (ast.If, ast.While, ast.IfExp, ast.Assert)) and parent.test is cur:
                return True
            if isinstance(parent, (ast.Return, ast.Yield, ast.YieldFrom)):
                return True
            if isinstance(parent, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
                targets = parent.targets if isinstance(parent, ast.Assign) else [parent.target]
                names = {x.id for t in targets for x in ast.walk(t) if isinstance(x, ast.Name)}
                return bool(names & self.logic_names)
            if isinstance(parent, ast.stmt):
                return False
            cur = parent

    def is_repo_async(self, func) -> bool:
        hit = None
        if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) and self.cls is not None \
                and func.value.id == self.self_name:
            hit = self.sc.find_method(self.mod, self.cls, func.attr, 0)
        else:
            hit = self.sc.resolve_expr(self.mod, func, self.local)
        return hit is not None and isinstance(hit[1], ast.AsyncFunctionDef)

    # ---- scan ----------------------------------------------------------------------------
    def run(self) -> None:
        add = self.sc.add
        for node in self.walk():
            if isinstance(node, (ast.Name, ast.Attribute)):
                self.follow(node)
                parent = self.parents.get(id(node))
                if isinstance(parent, ast.Attribute) and parent.value is node:
                    continue
                q = self.qual(node)
                if q is not None:
                    call = parent if isinstance(parent, ast.Call) and parent.func is node else None
                    self.classify(q, node, call)
            if isinstance(node, ast.Subscript):
                self.check_environ_subscript(node)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                self.check_method_call(node)
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                call = node.value
                q = self.qual(call.func)
                if q in DROPPED_ASYNCIO or self.is_repo_async(call.func):
                    add(self.mod, node, "unawaited-async", "coroutine created and not awaited")

    def follow(self, node) -> None:
        if isinstance(node, ast.Name) and not isinstance(node.ctx, ast.Load):
            return
        parent = self.parents.get(id(node))
        if isinstance(parent, ast.Attribute) and parent.value is node:
            return  # the full chain is followed at its top
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and self.cls is not None \
                and node.value.id == self.self_name:
            self.sc.enqueue(self.sc.find_method(self.mod, self.cls, node.attr, 0))
            return
        hit = self.sc.resolve_expr(self.mod, node, self.local)
        if hit is None and isinstance(node, ast.Attribute):
            # Follow the longest resolvable prefix, for example a class behind `mod.Cls.attr`.
            cur = node.value
            while hit is None and isinstance(cur, (ast.Attribute, ast.Name)):
                hit = self.sc.resolve_expr(self.mod, cur, self.local)
                cur = cur.value if isinstance(cur, ast.Attribute) else None
        self.sc.enqueue(hit)

    def classify(self, q: str, node: ast.AST, call: Optional[ast.Call]) -> None:
        add = lambda kind, source=q: self.sc.add(self.mod, node, kind, source)  # noqa: E731
        if matches(q, THREAD):
            return add("thread")
        if matches(q, UNAWAITED):
            return add("unawaited-async")
        if matches(q, NETWORK):
            return add("network")
        if q in OPEN_FUNCS:
            if call is not None:
                mode = arg_at(call, 1, "mode")
                text = str_const(mode)
                if mode is not None and (text is None or any(c in text for c in "wax+")):
                    add("fs-write", f"{q}(mode for writing)")
            return None
        if q == "os.open":
            if call is not None:
                flags = arg_at(call, 1, "flags")
                if flags is not None and self.qual(flags) != "os.O_RDONLY":
                    add("fs-write", "os.open(flags for writing)")
            return None
        if matches(q, FS_WRITE):
            return add("fs-write")
        if matches(q, RANDOM):
            return add("random")
        if q == "random.Random":
            if call is not None and (arg_at(call, 0, "x") is None or is_none(arg_at(call, 0, "x"))):
                add("random", "random.Random() without a seed")
            return None
        if q.startswith("numpy.random.") and call is not None:
            name = q.split(".")[2]
            if name in NUMPY_GENERATORS:
                seed = arg_at(call, 0, "seed")
                if seed is None or is_none(seed):
                    add("random", f"{q}() without a seed")
            elif name not in NUMPY_NOT_RANDOM:
                add("random", f"{q} (numpy global random state)")
            return None
        if matches(q, CLOCK):
            return add("clock")
        if q in LOGIC_CLOCKS:
            if call is not None and self.used_for_logic(call):
                add("clock", f"{q} used for logic")
            return None
        if q == "locale.setlocale":
            if call is not None:
                value = arg_at(call, 1, "locale")
                if value is not None and not is_none(value):
                    add("locale", "locale.setlocale (new value)")
            return None
        if matches(q, LOCALE_READERS):
            return add("locale")
        if matches(q, LOCALE_PARSERS):
            return add("locale", f"{q} (locale-dependent parsing)")
        if q in ("time.strptime", "datetime.datetime.strptime", "datetime.date.strptime"):
            if call is not None:
                self.check_strptime(call, node, q)
            return None
        if q in ZONE_CTORS:
            if call is not None:
                zone = arg_at(call, 0, "key")
                if zone is not None and str_const(zone) is None:
                    add("locale", f"{q} (zone passed through)")
            return None
        if q in ENV_FUNCS and call is not None:
            name = str_const(arg_at(call, 0, "key"))
            if name is not None and env_var_signal(name, ENV_FUNCS[q]):
                add("locale", f"{q}({name!r})")
            return None
        return None

    def check_strptime(self, call: ast.Call, node: ast.AST, label: str) -> None:
        fmt = arg_at(call, 1, "format")
        if fmt is None:
            return
        text = str_const(fmt)
        if text is None or any(d in text for d in LOCALE_DIRECTIVES):
            self.sc.add(self.mod, node, "locale", f"{label} (locale-dependent parsing)")

    def check_method_call(self, call: ast.Call) -> None:
        func = call.func
        assert isinstance(func, ast.Attribute)
        q = self.qual(func)
        # A chain that starts at an import alias (os.mkdir, asyncio.create_task) is handled by
        # classify(); the method-name rules below cover receivers of unknown type.
        root = func.value
        while isinstance(root, ast.Attribute):
            root = root.value
        if isinstance(root, ast.Name) and root.id not in self.local and root.id in self.mod.aliases:
            return
        name = func.attr
        add = lambda kind, source: self.sc.add(self.mod, call, kind, source)  # noqa: E731
        if name == "run_in_executor":
            add("thread", ".run_in_executor()")
        elif name in ASYNC_SCHEDULE_METHODS:
            add("unawaited-async", f".{name}()")
        elif name in FS_WRITE_METHODS:
            add("fs-write", f".{name}()")
        elif name == "open":
            mode = arg_at(call, 0, "mode")
            text = str_const(mode)
            if mode is not None and text is not None and any(c in text for c in "wax+"):
                add("fs-write", ".open(mode for writing)")
        elif name == "strptime" and q not in ("time.strptime", "datetime.datetime.strptime", "datetime.date.strptime"):
            self.check_strptime(call, call, ".strptime()")

    def check_environ_subscript(self, node: ast.Subscript) -> None:
        if self.qual(node.value) != "os.environ":
            return
        key = node.slice
        if isinstance(key, ast.Index):  # Python < 3.9
            key = key.value  # type: ignore[attr-defined]
        name = str_const(key)
        if name is None:
            return
        write = isinstance(node.ctx, (ast.Store, ast.Del))
        if env_var_signal(name, write):
            self.sc.add(self.mod, node, "locale", f"os.environ[{name!r}]" + (" (written)" if write else ""))


def scan(repo_root: str, rel_file: str, symbol: str) -> List[dict]:
    return Scanner(repo_root).run(rel_file, symbol)


def main(argv: List[str]) -> int:
    try:
        if len(argv) == 3:
            req = {"repoRoot": argv[0], "file": argv[1], "symbol": argv[2]}
        else:
            req = json.loads(sys.stdin.read())
        for k in ("repoRoot", "file", "symbol"):
            if not isinstance(req.get(k), str) or not req[k]:
                raise ScanError(f"request field {k!r} must be a non-empty string")
        signals = scan(req["repoRoot"], req["file"], req["symbol"])
        out = {"ok": True, "signals": signals}
        code = 0
    except (ScanError, OSError, ValueError, RecursionError) as e:
        out = {"ok": False, "error": str(e) or type(e).__name__}
        code = 2
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    sys.stdout.write("\n")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
