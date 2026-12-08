// Toolkit_CLI flag parser (moved from command.ts in task 20.2; Requirements
// 18.1, 18.4, 18.6). Types only from command.ts, so there is no runtime
// import cycle.

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { CommandSpec, FlagSpec, FlagValues } from "./command.js";

export type ParseResult = { ok: true; flags: FlagValues } | { ok: false; reason: string };

/** Parses `--name value`, `--name=value` and boolean `--name`; rejects positionals, unknown and repeated flags. */
export function parseFlags(spec: CommandSpec, argv: readonly string[], cwd: string): ParseResult {
  const byName = new Map(spec.flags.map((f) => [f.name, f]));
  const flags: FlagValues = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--") || a === "--") return { ok: false, reason: `unexpected argument: ${a}` };
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    const f = byName.get(name);
    if (f === undefined) return { ok: false, reason: `unknown flag: --${name}` };
    if (flags[name] !== undefined) return { ok: false, reason: `flag given twice: --${name}` };
    if (f.kind === "boolean") {
      if (eq >= 0) return { ok: false, reason: `--${name} takes no value` };
      flags[name] = true;
      continue;
    }
    let raw: string | undefined;
    if (eq >= 0) raw = a.slice(eq + 1);
    else {
      raw = argv[i + 1];
      if (raw === undefined || raw.startsWith("--")) return { ok: false, reason: `missing value for --${name}` };
      i++;
    }
    if (raw === "") return { ok: false, reason: `empty value for --${name}` };
    const v = parseValue(f, raw, cwd);
    if (!v.ok) return v;
    flags[name] = v.value;
  }
  for (const f of spec.flags) {
    if (f.required === true && flags[f.name] === undefined) return { ok: false, reason: `missing required flag: --${f.name}` };
  }
  return { ok: true, flags };
}

function parseValue(f: FlagSpec, raw: string, cwd: string): { ok: true; value: string | number } | { ok: false; reason: string } {
  switch (f.kind) {
    case "int": {
      if (!/^-?\d+$/.test(raw)) return { ok: false, reason: `--${f.name} must be an integer, got ${JSON.stringify(raw)}` };
      const n = Number(raw);
      if (!Number.isSafeInteger(n)) return { ok: false, reason: `--${f.name} is out of range: ${raw}` };
      return { ok: true, value: n };
    }
    case "path":
      return { ok: true, value: resolve(cwd, raw) };
    case "file":
    case "dir": {
      const abs = resolve(cwd, raw);
      const st = existsSync(abs) ? statSync(abs) : undefined;
      if (st === undefined) return { ok: false, reason: `--${f.name}: path does not exist: ${abs}` };
      if (f.kind === "file" && !st.isFile()) return { ok: false, reason: `--${f.name}: not a file: ${abs}` };
      if (f.kind === "dir" && !st.isDirectory()) return { ok: false, reason: `--${f.name}: not a directory: ${abs}` };
      return { ok: true, value: abs };
    }
    default:
      return { ok: true, value: raw };
  }
}
