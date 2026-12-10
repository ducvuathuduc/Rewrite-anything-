"""Two independent call-graph extractors for Python modules (stdlib ast only).

usage: python3 extract_py.py <lib> <source-label> <root> <file.py>... > out.json

semantic (GROUND TRUTH): scope-aware. A Name load that is not bound locally in the
  function and resolves to a module-level function -> edge; a call to a module-level
  class -> edges to its __init__/__new__ (own or inherited inside the module);
  self.m / cls.m inside class C -> C.m resolved through in-module bases; C.m -> C.m.
syntactic (what the graph is built from): no scopes, no classes resolution. Any Name
  equal to a module-level function name -> edge (even if shadowed); any attribute
  .m -> edges to EVERY method named m in the module; a class name -> its __init__.
"""
import ast, json, sys

lib, label, root, files = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]

units, index = [], {}
mods = []
for f in files:
    rel = f[len(root):].lstrip("/") if f.startswith(root) else f
    src = open(f, encoding="utf8").read()
    tree = ast.parse(src)
    funcs, classes = {}, {}
    for st in tree.body:
        if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
            funcs[st.name] = st
        elif isinstance(st, ast.ClassDef):
            classes[st.name] = st
    def add(name, node, exported):
        uid = f"{rel}#{name}"
        if uid in index: return
        index[uid] = len(units)
        units.append({"id": uid, "name": name, "file": rel, "line": node.lineno, "loc": node.end_lineno - node.lineno + 1, "exported": exported})
    for n, st in funcs.items(): add(n, st, not n.startswith("_"))
    methods = {}
    for cn, c in classes.items():
        for st in c.body:
            if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                add(f"{cn}.{st.name}", st, not cn.startswith("_") and not (st.name.startswith("_") and not st.name.startswith("__")))
                methods.setdefault(cn, {})[st.name] = st
    mods.append((rel, tree, funcs, classes, methods))

def local_names(fn):
    names = set(a.arg for a in fn.args.args + fn.args.kwonlyargs + fn.args.posonlyargs)
    if fn.args.vararg: names.add(fn.args.vararg.arg)
    if fn.args.kwarg: names.add(fn.args.kwarg.arg)
    for n in ast.walk(fn):
        if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)): names.add(n.id)
        elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and n is not fn: names.add(n.name)
        elif isinstance(n, (ast.Import, ast.ImportFrom)):
            for a in n.names: names.add((a.asname or a.name).split(".")[0])
    glob = set()
    for n in ast.walk(fn):
        if isinstance(n, (ast.Global, ast.Nonlocal)): glob.update(n.names)
    return names - glob

def edges_for(mode):
    out = set()
    for rel, tree, funcs, classes, methods in mods:
        def bases(cn, seen=None):
            seen = seen or set()
            if cn in seen or cn not in classes: return []
            seen.add(cn)
            res = [cn]
            for b in classes[cn].bases:
                if isinstance(b, ast.Name): res += bases(b.id, seen)
            return res
        def resolve_method(cn, m):
            for c in bases(cn):
                if m in methods.get(c, {}): return f"{rel}#{c}.{m}"
            return None
        all_method_names = {}
        for cn, ms in methods.items():
            for m in ms: all_method_names.setdefault(m, []).append(f"{rel}#{cn}.{m}")
        owners = [(f"{rel}#{n}", fn, None) for n, fn in funcs.items()]
        for cn, ms in methods.items():
            for m, fn in ms.items(): owners.append((f"{rel}#{cn}.{m}", fn, cn))
        for uid, fn, cls in owners:
            locs = local_names(fn) if mode == "semantic" else set()
            called = set()
            for n in ast.walk(fn):
                if isinstance(n, ast.Call): called.add(id(n.func))
            for n in ast.walk(fn):
                tgt = []
                if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load):
                    if n.id in locs: continue
                    if n.id in funcs: tgt.append(f"{rel}#{n.id}")
                    elif n.id in classes:
                        if mode == "semantic":
                            if id(n) in called:
                                for m in ("__init__", "__new__"):
                                    r = resolve_method(n.id, m)
                                    if r: tgt.append(r)
                        else:
                            if "__init__" in methods.get(n.id, {}): tgt.append(f"{rel}#{n.id}.__init__")
                elif isinstance(n, ast.Attribute) and isinstance(n.ctx, ast.Load):
                    if mode == "semantic":
                        v = n.value
                        if isinstance(v, ast.Name) and v.id in ("self", "cls") and cls:
                            r = resolve_method(cls, n.attr)
                            if r: tgt.append(r)
                        elif isinstance(v, ast.Name) and v.id in classes and v.id not in locs:
                            r = resolve_method(v.id, n.attr)
                            if r: tgt.append(r)
                        elif isinstance(v, ast.Call) and isinstance(v.func, ast.Name) and v.func.id == "super" and cls:
                            for b in bases(cls)[1:]:
                                if n.attr in methods.get(b, {}): tgt.append(f"{rel}#{b}.{n.attr}"); break
                    else:
                        tgt += all_method_names.get(n.attr, [])
                for t in tgt:
                    if t != uid and t in index: out.add((index[uid], index[t]))
    return sorted(out)

base = {"lib": lib, "lang": "python", "source": label, "units": units}
json.dump({
    "syntactic": {**base, "extractor": "syntactic: ast names, no scopes; attribute .m -> every method named m", "edges": edges_for("syntactic")},
    "semantic": {**base, "extractor": "semantic: ast with local-scope shadowing, self/cls/Class.m resolution through in-module bases, class call -> __init__/__new__", "edges": edges_for("semantic")},
}, sys.stdout)
