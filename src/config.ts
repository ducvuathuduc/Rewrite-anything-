/**
 * Config — paths and environment. Keys are read from env at runtime and
 * never hardcoded. A local .env file is loaded if present (gitignored).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_DIR = join(PROJECT_ROOT, "vendor", "date-fns", "pkgs", "core", "src");
export const REPO_ROOT = join(PROJECT_ROOT, "vendor", "date-fns");
export const RUNS_DIR = join(PROJECT_ROOT, "runs");
export const SIE_JOBS_DIR = join(PROJECT_ROOT, "sie-jobs");
export const GO_MODULE_NAME = "datefns-port";

/** Name of the Held_Out_Trace vault key variable (src/bench/held-out-vault.ts); never loaded from .env here. */
const HELDOUT_KEY_ENV_NAME = "TWINPORT_HELDOUT_KEY";

/** Load `<root>/.env` into process.env without overriding set variables.
 *  `root` defaults to PROJECT_ROOT. Callers compiled outside `dist/` (the
 *  scripts build lands this file in `dist-scripts/src/`) pass the repo root. */
export function loadDotEnv(root: string = PROJECT_ROOT): void {
  const p = join(root, ".env");
  if (!existsSync(p)) return;
  // Split on CRLF too: a .env saved on Windows must not leave "\r" on the
  // end of a key value (the value would then miss in currentKeyValues()).
  for (const line of readFileSync(p, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    // The Held_Out_Trace vault key reaches the scorer process only (task 23.4):
    // a process that loads .env must not pass it on to a Coding_Agent child.
    if (m && m[1] === HELDOUT_KEY_ENV_NAME) continue;
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

/** Env var names that hold provider key values. */
export const KEY_ENV_NAMES = ["SIE_API_KEY", "FIREWORKS_API_KEY", "LEBREL_API_KEY", "STEPFUN_API_KEY"] as const;

/** The SIE, Fireworks, Lebrel and StepFun key values currently set (env first, then
 *  the local .env), for redaction. Empty values are left out. Never log the
 *  return value. `root` is the directory holding `.env` (default PROJECT_ROOT). */
export function currentKeyValues(root: string = PROJECT_ROOT): string[] {
  loadDotEnv(root);
  const values: string[] = [];
  for (const name of KEY_ENV_NAMES) {
    const v = (process.env[name] ?? "").trim();
    if (v !== "") values.push(v);
  }
  return values;
}

/** Path to the Go toolchain. GO_BIN (env, else the local .env, loaded here so
 *  callers need not load it) wins when non-blank; otherwise the per-user
 *  install under ~/.local/go/bin (go.exe on Windows) when present; else "go". */
export function goBin(): string {
  loadDotEnv();
  const configured = (process.env.GO_BIN ?? "").trim();
  if (configured !== "") return configured;
  const local = join(homedir(), ".local", "go", "bin", process.platform === "win32" ? "go.exe" : "go");
  if (existsSync(local)) return local;
  return "go";
}

/** Model the Nexus Fireworks router picks when no model id is configured. */
export const FIREWORKS_ROUTER_DEFAULT_MODEL = "auto";
/** Lebrel model used when LEBREL_MODEL is not set. */
export const LEBREL_BUILTIN_DEFAULT_MODEL = "lebrel/deepseek-v4.1-flash-uncensored";
/** StepFun Step Plan (OpenAI-compatible chat completions). */
export const STEPFUN_DEFAULT_BASE_URL = "https://api.stepfun.ai/step_plan/v1";
/** StepFun model used when neither --model nor STEPFUN_MODEL is set. */
export const STEPFUN_BUILTIN_DEFAULT_MODEL = "step-5";

export type LlmProvider = "fireworks" | "lebrel" | "stepfun";

/** Where the requested model id came from (Requirement 3.1, 3.2):
 *  the CLI option, the provider's env variable, or the default used only
 *  when neither is set ("router default" for Fireworks, whose default is
 *  the Nexus Auto router; "built-in default" for Lebrel and StepFun). */
export type ModelSource = "--model" | "FIREWORKS_MODEL" | "LEBREL_MODEL" | "STEPFUN_MODEL" | "router default" | "built-in default";

function nonBlank(v: string | undefined): string | undefined {
  const t = (v ?? "").trim();
  return t === "" ? undefined : t;
}

/** Model id precedence: `--model`, else the provider's env variable
 *  (FIREWORKS_MODEL, LEBREL_MODEL or STEPFUN_MODEL), else the default.
 *  Blank values count as unset. `vars` defaults to process.env (call
 *  loadDotEnv first). */
export function resolveModel(
  provider: LlmProvider,
  cliModel: string | undefined,
  vars: Record<string, string | undefined> = process.env,
): { model: string; source: ModelSource } {
  const cli = nonBlank(cliModel);
  if (cli) return { model: cli, source: "--model" };
  if (provider === "stepfun") {
    const fromEnv = nonBlank(vars.STEPFUN_MODEL);
    return fromEnv
      ? { model: fromEnv, source: "STEPFUN_MODEL" }
      : { model: STEPFUN_BUILTIN_DEFAULT_MODEL, source: "built-in default" };
  }
  if (provider === "fireworks") {
    const fromEnv = nonBlank(vars.FIREWORKS_MODEL);
    return fromEnv
      ? { model: fromEnv, source: "FIREWORKS_MODEL" }
      : { model: FIREWORKS_ROUTER_DEFAULT_MODEL, source: "router default" };
  }
  const fromEnv = nonBlank(vars.LEBREL_MODEL);
  return fromEnv
    ? { model: fromEnv, source: "LEBREL_MODEL" }
    : { model: LEBREL_BUILTIN_DEFAULT_MODEL, source: "built-in default" };
}

export interface EnvConfig {
  lebrelApiKey: string;
  lebrelBaseUrl: string;
  lebrelModel: string;
  lebrelModelSource: ModelSource;
  sieApiKey: string;
  sieBaseUrl: string;
  /** Nexus Fireworks — the demo LLM since Lebrel credits were exhausted
   *  (08/12/2026). OpenAI-compatible, model "auto" (Nexus Auto router). */
  fireworksApiKey: string;
  fireworksBaseUrl: string;
  fireworksModel: string;
  /** "FIREWORKS_MODEL" when the env variable is set, else "router default". */
  fireworksModelSource: ModelSource;
  /** StepFun Step Plan, OpenAI-compatible. Used for the pinned-model A/B
   *  (08/12/2026): the Fireworks Nexus plan returned different models per
   *  arm under "auto" and allows no pinned open model. */
  stepfunApiKey: string;
  stepfunBaseUrl: string;
  stepfunModel: string;
  /** "STEPFUN_MODEL" when the env variable is set, else "built-in default". */
  stepfunModelSource: ModelSource;
}

export function readEnv(): EnvConfig {
  loadDotEnv();
  const lebrel = resolveModel("lebrel", undefined);
  const fireworks = resolveModel("fireworks", undefined);
  const stepfun = resolveModel("stepfun", undefined);
  return {
    lebrelApiKey: process.env.LEBREL_API_KEY ?? "",
    lebrelBaseUrl: process.env.LEBREL_BASE_URL ?? "https://attested.lebrel.ai/v1",
    lebrelModel: lebrel.model,
    lebrelModelSource: lebrel.source,
    sieApiKey: process.env.SIE_API_KEY ?? "",
    sieBaseUrl: process.env.SIE_BASE_URL ?? "https://api.superlinked.com",
    fireworksApiKey: process.env.FIREWORKS_API_KEY ?? "",
    fireworksBaseUrl: process.env.FIREWORKS_BASE_URL ?? "https://api.fireworks.ai/inference/v1",
    fireworksModel: fireworks.model,
    fireworksModelSource: fireworks.source,
    stepfunApiKey: process.env.STEPFUN_API_KEY ?? "",
    stepfunBaseUrl: nonBlank(process.env.STEPFUN_BASE_URL) ?? STEPFUN_DEFAULT_BASE_URL,
    stepfunModel: stepfun.model,
    stepfunModelSource: stepfun.source,
  };
}

/** Hostnames of the configured SIE and LLM endpoints: the Guard's G-DENY-6
 *  network allow-list. */
export function allowedHosts(env: EnvConfig): string[] {
  const hosts: string[] = [];
  for (const url of [env.sieBaseUrl, env.lebrelBaseUrl, env.fireworksBaseUrl, env.stepfunBaseUrl]) {
    try {
      hosts.push(new URL(url).hostname);
    } catch {
      // ignore malformed; guard will deny the call
    }
  }
  return [...new Set(hosts)];
}
