// Python Source_Adapter (task 12.2; Requirements 2.1, 3.4; design "Adapter registry",
// "Runner harness protocol and pinned-environment injection").
//
// Every language step runs in a Python child process over harness programs in
// `harness/python/`:
//
//   discoverUnits      twinport_signature.py discover <root>
//   readSignature      twinport_signature.py signature <root> <file> <symbol>
//   harvestRealInputs  twinport_harvest.py <root> <file> <symbol> <max_args>
//   runCase            twinport_runner.py <root>, through runCaseInChild (one fresh child per Case)
//
// The signature and harvest programs read source text with `ast` and import
// nothing, so the checkout is never executed or written (Requirement 3.8); every
// child runs with `-B` (no __pycache__).
//
// Signature rules (decided here, see twinport_signature.py): a parameter or return
// with no type hint, or `Any`, gets PYTHON_ANY (null | bool | int | float | str) and
// is listed in `untyped`; a hint with no Canonical_Value form, `*args`, `**kwargs`
// or a keyword-only parameter without a default makes readSignature throw
// PythonSignatureError naming each one.
//
// Child environment (Requirement 6.9): only PYTHON_ENV_VARS from the parent, plus
// PYTHONHASHSEED=0 and PYTHONIOENCODING=utf-8 (fixed hash order and stdout
// encoding), plus the user-declared variables, which win.

import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Canonical } from "../../engine/canonical.js";
import { CASE_TIME_LIMIT_MS, type ChildCommand, childEnv, runCaseInChild, runChild } from "../../engine/child-runner.js";
import { canonicalSchema } from "../../engine/harness-protocol.js";
import type { Case, CanonicalType, ParamSignature, UnitRef, UnitSignature } from "../../engine/types.js";
import type { CaseEnv, CaseResult, HarvestResult, SourceAdapter, ToolchainReq } from "../types.js";

/** Directory of the Python harness programs (`<package root>/harness/python`). */
export const PYTHON_HARNESS_DIR = fileURLToPath(new URL("../../../harness/python/", import.meta.url));

const harnessFile = (name: string): string => `${PYTHON_HARNESS_DIR}${name}`;

/** Parent variables a Python child needs: interpreter start-up, temp files, user site-packages (tzdata). */
export const PYTHON_ENV_VARS = [
  "PATH",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
];

/** Variables every Python child gets unless the user declares them. */
export const PYTHON_FIXED_VARS: Readonly<Record<string, string>> = { PYTHONHASHSEED: "0", PYTHONIOENCODING: "utf-8" };

/** Interpreter flags: no bytecode files, UTF-8 mode. */
export const PYTHON_FLAGS = ["-B", "-X", "utf8"] as const;

/** Wall-clock limit of one discover, signature or harvest call. */
export const PYTHON_TOOL_TIMEOUT_MS = 60_000;

/** Type of an un-annotated (or `Any`) parameter or return. */
export const PYTHON_ANY: CanonicalType = {
  t: "union",
  of: [{ t: "null" }, { t: "bool" }, { t: "int" }, { t: "float" }, { t: "str" }],
};

export const PYTHON_INSTALL_HINT =
  "Install Python 3.9 or later from https://www.python.org/downloads/ and put `python` on PATH " +
  "(or set TWINPORT_PYTHON to the interpreter path); on Windows also run `python -m pip install tzdata` for IANA time zones.";

/** The interpreter command: TWINPORT_PYTHON, else `python` on Windows and `python3` elsewhere. */
export function pythonCommand(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const configured = (env.TWINPORT_PYTHON ?? "").trim();
  if (configured !== "") return configured;
  return platform === "win32" ? "python" : "python3";
}

/** The source toolchain entry for a pair whose source language is Python (Requirements 2.3, 2.4). */
export function pythonToolchain(python: string = pythonCommand()): ToolchainReq {
  return {
    adapter: "source",
    name: "python",
    versionQuery: { command: python, args: ["--version"] },
    installHint: PYTHON_INSTALL_HINT,
    envVars: [...PYTHON_ENV_VARS],
  };
}

/** A Unit_Signature the adapter cannot build (bad hint, unpassable parameter). */
export class PythonSignatureError extends Error {
  constructor(
    readonly unit: UnitRef,
    readonly problems: readonly { name: string; annotation: string | null; reason: string }[],
  ) {
    super(
      `${unit.file}#${unit.symbol}: unsupported signature: ${problems
        .map((p) => `${p.name}${p.annotation !== null ? ` (${p.annotation})` : ""}: ${p.reason}`)
        .join("; ")}`,
    );
    this.name = "PythonSignatureError";
  }
}

/** A harness program failed (did not start, timed out, exited non-zero or printed bad JSON). */
export class PythonToolError extends Error {
  constructor(readonly step: string, detail: string) {
    super(`python ${step} failed: ${detail}`);
    this.name = "PythonToolError";
  }
}

export interface PythonAdapterOptions {
  /** Interpreter command or path; defaults to `pythonCommand()`. */
  python?: string;
  /** Parent environment to copy PYTHON_ENV_VARS from; default `process.env`. */
  parentEnv?: NodeJS.ProcessEnv;
  /** Current key values; a variable holding one never reaches a child. */
  keyValues?: readonly string[];
  /** Per-Case wall limit; default CASE_TIME_LIMIT_MS (Requirement 2.7). */
  caseTimeoutMs?: number;
  /** Limit of discover, signature and harvest calls; default PYTHON_TOOL_TIMEOUT_MS. */
  toolTimeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Harness output schemas (the child's stdout is untrusted input)

const canonicalTypeSchema: z.ZodType<CanonicalType> = z.lazy(() =>
  z.union([
    z.object({ t: z.enum(["null", "undefined", "bool", "int", "float", "str", "bytes", "datetime", "decimal"]) }).strict(),
    z.object({ t: z.enum(["list", "set"]), of: canonicalTypeSchema }).strict(),
    z.object({ t: z.literal("map"), key: canonicalTypeSchema, value: canonicalTypeSchema }).strict(),
    z.object({ t: z.literal("union"), of: z.array(canonicalTypeSchema).min(1) }).strict(),
  ]),
) as z.ZodType<CanonicalType>;

const unitRefSchema = z.object({ file: z.string().min(1), symbol: z.string().min(1) }).strict();

const discoverSchema = z.array(unitRefSchema);

const signatureSchema = z
  .object({
    unit: unitRefSchema,
    params: z.array(
      z
        .object({
          name: z.string().min(1),
          type: canonicalTypeSchema,
          annotation: z.string().nullable(),
          mutable: z.literal(true).optional(),
        })
        .strict(),
    ),
    returns: canonicalTypeSchema,
    untyped: z.array(z.string()),
    unsupported: z.array(z.object({ name: z.string(), annotation: z.string().nullable(), reason: z.string() }).strict()),
  })
  .strict();

const harvestSchema = z
  .object({ cases: z.array(z.array(canonicalSchema)), skipped: z.number().int().min(0), files: z.array(z.string()) })
  .strict();

/** The signature program's full answer, with the hint text and the un-annotated names. */
export type PythonSignatureDetail = z.output<typeof signatureSchema>;

// ---------------------------------------------------------------------------

function checkUnitRef(unit: UnitRef): void {
  const file = unit.file;
  if (isAbsolute(file) || file.includes("\\") || file.split("/").includes("..") || !file.endsWith(".py")) {
    throw new PythonToolError("request", `${file} is not a root-relative .py path with "/" separators`);
  }
}

export interface PythonSourceAdapter extends SourceAdapter {
  /** The signature with hint text and the un-annotated names (`untyped`); throws PythonSignatureError like readSignature. */
  readSignatureDetail(repoRoot: string, unit: UnitRef): Promise<PythonSignatureDetail>;
  /** Harvest result plus the test files that call the Unit. */
  harvestDetail(repoRoot: string, signature: UnitSignature): Promise<HarvestResult & { files: string[] }>;
}

/** The Python Source_Adapter. */
export function createPythonSource(opts: PythonAdapterOptions = {}): PythonSourceAdapter {
  const python = opts.python ?? pythonCommand(opts.parentEnv);
  const toolTimeout = opts.toolTimeoutMs ?? PYTHON_TOOL_TIMEOUT_MS;

  async function tool<T>(step: string, script: string, args: string[], repoRoot: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
    if (!existsSync(repoRoot)) throw new PythonToolError(step, `root ${repoRoot} does not exist`);
    const run = await runChild(
      { command: python, args: [...PYTHON_FLAGS, harnessFile(script), ...args], cwd: repoRoot },
      {
        stdin: "",
        env: childEnv({
          toolchainVars: PYTHON_ENV_VARS,
          vars: PYTHON_FIXED_VARS,
          parentEnv: opts.parentEnv,
          keyValues: opts.keyValues,
        }),
        timeoutMs: toolTimeout,
      },
    );
    if (run.kind === "spawn error") throw new PythonToolError(step, `"${python}" did not start: ${run.message}. ${PYTHON_INSTALL_HINT}`);
    if (run.kind === "timeout") throw new PythonToolError(step, `no answer within ${toolTimeout} ms`);
    if (run.kind === "stdout limit") throw new PythonToolError(step, "output too large");
    if (run.code !== 0) {
      const err = run.stderr.trim();
      throw new PythonToolError(step, `exit code ${run.code ?? run.signal}${err !== "" ? `: ${err.split(/\r?\n/).slice(-5).join(" ")}` : ""}`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(run.stdout.toString("utf-8"));
    } catch {
      throw new PythonToolError(step, "output is not JSON");
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new PythonToolError(step, `output does not match the expected shape: ${parsed.error.issues[0]?.message}`);
    return parsed.data;
  }

  async function readSignatureDetail(repoRoot: string, unit: UnitRef): Promise<PythonSignatureDetail> {
    checkUnitRef(unit);
    const detail = await tool("signature", "twinport_signature.py", ["signature", repoRoot, unit.file, unit.symbol], repoRoot, signatureSchema);
    if (detail.unsupported.length > 0) throw new PythonSignatureError(unit, detail.unsupported);
    return detail;
  }

  async function harvestDetail(repoRoot: string, signature: UnitSignature): Promise<HarvestResult & { files: string[] }> {
    checkUnitRef(signature.unit);
    const out = await tool(
      "harvest",
      "twinport_harvest.py",
      [repoRoot, signature.unit.file, signature.unit.symbol, String(signature.params.length)],
      repoRoot,
      harvestSchema,
    );
    const cases: Case[] = out.cases.map((args: Canonical[]) => ({ origin: "real", args }));
    return { cases, skipped: out.skipped, files: out.files };
  }

  return {
    async discoverUnits(repoRoot: string): Promise<UnitRef[]> {
      return tool("discover", "twinport_signature.py", ["discover", repoRoot], repoRoot, discoverSchema);
    },

    readSignatureDetail,

    // Un-annotated parameters keep the dynamic type (the Fuzzer still sends
    // every scalar) and are listed in `untyped`: the gate infers their input
    // contract from Real_Inputs and the port signature (src/engine/contract.ts).
    // `evidence` (fixture Cases) is not used to narrow the type itself.
    async readSignature(repoRoot: string, unit: UnitRef, _evidence?: readonly Case[]): Promise<UnitSignature> {
      const d = await readSignatureDetail(repoRoot, unit);
      const params: ParamSignature[] = d.params.map((p) => (p.mutable ? { name: p.name, type: p.type, mutable: true } : { name: p.name, type: p.type }));
      const untyped = d.untyped.filter((n) => n !== "<return>" && params.some((p) => p.name === n));
      return { unit: { file: d.unit.file, symbol: d.unit.symbol }, params, returns: d.returns, ...(untyped.length === 0 ? {} : { untyped }) };
    },

    harvestDetail,

    async harvestRealInputs(repoRoot: string, signature: UnitSignature): Promise<HarvestResult> {
      const { cases, skipped } = await harvestDetail(repoRoot, signature);
      return { cases, skipped };
    },

    async runCase(repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
      const cmd: ChildCommand = {
        command: python,
        args: [...PYTHON_FLAGS, harnessFile("twinport_runner.py"), repoRoot],
        cwd: repoRoot,
      };
      return runCaseInChild(cmd, signature, cs, { ...env, vars: { ...PYTHON_FIXED_VARS, ...env.vars } }, {
        toolchainVars: PYTHON_ENV_VARS,
        parentEnv: opts.parentEnv,
        keyValues: opts.keyValues,
        timeoutMs: opts.caseTimeoutMs ?? CASE_TIME_LIMIT_MS,
      });
    },
  };
}
