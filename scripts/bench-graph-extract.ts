// Regenerate the committed call graphs + source corpora used by `npm run bench:graph`.
// NOT needed to run the benchmark (outputs are committed); needs network, git and python3.
//
//   npx tsx scripts/bench-graph-extract.ts            # all libs
//   npx tsx scripts/bench-graph-extract.ts date-fns   # one lib
//
// Writes bench/graph/data/<lib>/callgraph.json  ({syntactic, semantic} graphs)
//        bench/graph/data/<lib>/corpus.json.gz   ({files: {relPath: text}}) - the flat baselines' corpus
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { semanticGraph, syntacticGraph, type CallGraph } from "../bench/graph/lib/extract-ts.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CACHE = path.join(ROOT, "bench/graph/.cache");
const DATA = path.join(ROOT, "bench/graph/data");
export const DATEFNS_SHA = "a9739fb3e5384a810e90d7376446f6d84ecc5029";
const sh = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"] }).toString();

function fetchDateFns(): string {
  const dir = path.join(CACHE, "date-fns");
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(CACHE, { recursive: true });
    sh("git", ["clone", "--filter=blob:none", "--no-checkout", "-q", "https://github.com/date-fns/date-fns.git", dir]);
    sh("git", ["sparse-checkout", "set", "--no-cone", "/pkgs/core/src/**", "!/pkgs/core/src/locale/**", "!/pkgs/core/src/fp/**", "/pkgs/core/src/locale/en-US/**", "/pkgs/core/src/locale/_lib/**", "/pkgs/core/src/locale/types.ts", "/pkgs/tz/src/**", "/pkgs/utc/src/**", "/LICENSE.md", "/pkgs/core/LICENSE.md"], dir);
  }
  sh("git", ["checkout", "-q", "--detach", DATEFNS_SHA], dir);
  return dir;
}

function fetchTarball(name: string, url: string, sha256?: string): string {
  const dir = path.join(CACHE, name);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    const tgz = path.join(CACHE, `${name}.tgz`);
    sh("curl", ["-fsSL", "-o", tgz, url]);
    const got = crypto.createHash("sha256").update(fs.readFileSync(tgz)).digest("hex");
    if (sha256 && got !== sha256) throw new Error(`${name}: sha256 ${got} != ${sha256}`);
    console.log(`${name}: ${url} sha256=${got}`);
    sh("tar", ["xzf", tgz, "-C", dir, "--strip-components=1"]);
  }
  return dir;
}

function corpus(root: string, files: string[]): Buffer {
  const out: Record<string, string> = {};
  for (const f of files.sort()) out[f] = fs.readFileSync(path.join(root, f), "utf8");
  return zlib.gzipSync(JSON.stringify({ files: out }), { level: 9 });
}

function write(lib: string, syn: CallGraph, sem: CallGraph, root: string) {
  const dir = path.join(DATA, lib);
  fs.mkdirSync(dir, { recursive: true });
  const strip = (g: CallGraph) => ({ extractor: g.extractor, edges: g.edges });
  fs.writeFileSync(path.join(dir, "callgraph.json"), JSON.stringify({ lib, lang: syn.lang, source: syn.source, units: syn.units, syntactic: strip(syn), semantic: strip(sem) }));
  const files = [...new Set(syn.units.map((u) => u.file))];
  fs.writeFileSync(path.join(dir, "corpus.json.gz"), corpus(root, files));
  const diff = (a: CallGraph, b: CallGraph) => { const s = new Set(b.edges.map((e) => e.join())); return a.edges.filter((e) => !s.has(e.join())).length; };
  console.log(`${lib}: ${syn.units.length} units, syntactic ${syn.edges.length} edges, semantic ${sem.edges.length} edges (syn-only ${diff(syn, sem)}, sem-only ${diff(sem, syn)})`);
}

const want = new Set(process.argv.slice(2));
const on = (l: string) => want.size === 0 || want.has(l);

if (on("date-fns")) {
  const dir = fetchDateFns();
  const root = path.join(dir, "pkgs/core/src");
  const include = (r: string) => /(^|\/)index\.ts$/.test(r) && !r.startsWith("locale/") && !r.startsWith("fp/") && !r.includes("/test/") && r !== "index.ts";
  const label = `github.com/date-fns/date-fns@${DATEFNS_SHA} pkgs/core/src/**/index.ts (MIT)`;
  const syn = syntacticGraph("date-fns", "typescript", label, root, include);
  write("date-fns", syn, semanticGraph("date-fns", "typescript", label, root, include, syn), root);
  // E2 runtime slice: every core .ts (sources + upstream test.ts), en-US locale, @date-fns/tz + /utc sources, licence.
  const e2: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const r = path.relative(dir, p).split(path.sep).join("/");
      if (e.isDirectory()) walk(p);
      else if ((/\.ts$/.test(r) || (/^pkgs\/(tz|utc)\//.test(r) && /\.js$/.test(r))) && !/\.bench\.ts$/.test(r) && !/\/tests?\/.*\.(json)$/.test(r)) e2[r] = fs.readFileSync(p, "utf8");
    }
  };
  walk(path.join(dir, "pkgs"));
  e2["pkgs/core/LICENSE.md"] = fs.readFileSync(path.join(dir, "pkgs/core/LICENSE.md"), "utf8");
  fs.writeFileSync(path.join(DATA, "date-fns", "e2-src.json.gz"), zlib.gzipSync(JSON.stringify({ commit: DATEFNS_SHA, files: e2 }), { level: 9 }));
  console.log(`date-fns E2 slice: ${Object.keys(e2).length} files`);
}
if (on("lodash-es")) {
  const dir = fetchTarball("lodash-es", "https://registry.npmjs.org/lodash-es/-/lodash-es-4.17.21.tgz");
  const include = (r: string) => /^[^/]+\.js$/.test(r) && !["lodash.js", "lodash.default.js"].includes(r) && !/^(array|collection|date|function|lang|math|number|object|seq|string|util)\.(default\.)?js$/.test(r);
  const label = "npm lodash-es@4.17.21 (MIT), top-level modules only (category barrels excluded)";
  const syn = syntacticGraph("lodash-es", "javascript", label, dir, include);
  write("lodash-es", syn, semanticGraph("lodash-es", "javascript", label, dir, include, syn), dir);
}
if (on("python")) {
  // CPython stdlib modules (from the local interpreter, version recorded) + inflection 0.5.1 (Twinport py pairs)
  const pyver = sh("python3", ["-c", "import sys;print(sys.version.split()[0])"]).trim();
  const stdlib = sh("python3", ["-c", "import sysconfig;print(sysconfig.get_paths()['stdlib'])"]).trim();
  const inf = fetchTarball("inflection", "https://files.pythonhosted.org/packages/source/i/inflection/inflection-0.5.1.tar.gz");
  const root = path.join(CACHE, "python-src");
  fs.mkdirSync(path.join(root, "inflection"), { recursive: true });
  const mods = ["calendar.py", "colorsys.py", "_pydatetime.py", "textwrap.py"];
  for (const m of mods) fs.copyFileSync(path.join(stdlib, m), path.join(root, m));
  fs.copyFileSync(path.join(inf, "inflection/__init__.py"), path.join(root, "inflection/__init__.py"));
  const files = [...mods, "inflection/__init__.py"];
  const label = `CPython ${pyver} Lib/{calendar,colorsys,_pydatetime,textwrap}.py (PSF) + PyPI inflection 0.5.1 (MIT)`;
  const out = JSON.parse(sh("python3", [path.join(ROOT, "bench/graph/lib/extract_py.py"), "python", label, root, ...files.map((f) => path.join(root, f))]));
  write("python", out.syntactic, out.semantic, root);
}
