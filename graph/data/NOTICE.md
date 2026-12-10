# Third-party data in graph/data

These files are call graphs *extracted from* public MIT-licensed repositories at a
pinned commit. They contain function names, module paths, line counts and call
edges only (no source code). They exist so `npm run graph:build` works on a fresh
clone without cloning the source repositories.

| File | Source | Commit | Licence |
|---|---|---|---|
| `date-fns.callgraph.json` | https://github.com/date-fns/date-fns (`pkgs/core/src/*/index.ts`, `_lib/*/index.ts`) | `a9739fb3e5384a810e90d7376446f6d84ecc5029` | MIT, Copyright (c) 2021 Sasha Koss and Lesha Koss |
| `inflection.callgraph.json` | https://github.com/jpvanhal/inflection (`inflection/__init__.py`) | `1d1699df2a988bc3038326d1663ee2510df33a69` | MIT, Copyright (C) 2012-2020 Janne Vanhala |

Regenerate from a checkout:

```bash
git clone https://github.com/date-fns/date-fns.git /tmp/date-fns
git -C /tmp/date-fns checkout --detach a9739fb3e5384a810e90d7376446f6d84ecc5029
npx twinport graph extract --lang ts --root /tmp/date-fns --dirs pkgs/core/src,pkgs/core/src/_lib \
  --repo date-fns --url https://github.com/date-fns/date-fns --out graph/data/date-fns.callgraph.json
```

The extractor is syntactic (named imports + identifier calls). It does not see
method calls, re-exports, aliasing through objects or dynamic dispatch.
