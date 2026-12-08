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

export function loadDotEnv(): void {
  const p = join(PROJECT_ROOT, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export function goBin(): string {
  if (process.env.GO_BIN) return process.env.GO_BIN;
  const local = join(homedir(), ".local", "go", "bin", "go");
  if (existsSync(local)) return local;
  return "go";
}

export interface EnvConfig {
  lebrelApiKey: string;
  lebrelBaseUrl: string;
  lebrelModel: string;
  sieApiKey: string;
  sieBaseUrl: string;
  /** Nexus Fireworks — the demo LLM since Lebrel credits were exhausted
   *  (08/12/2026). OpenAI-compatible, model "auto" (Nexus Auto router). */
  fireworksApiKey: string;
  fireworksBaseUrl: string;
  fireworksModel: string;
}

export function readEnv(): EnvConfig {
  loadDotEnv();
  return {
    lebrelApiKey: process.env.LEBREL_API_KEY ?? "",
    lebrelBaseUrl: process.env.LEBREL_BASE_URL ?? "https://attested.lebrel.ai/v1",
    lebrelModel: process.env.LEBREL_MODEL ?? "lebrel/deepseek-v4.1-flash-uncensored",
    sieApiKey: process.env.SIE_API_KEY ?? "",
    sieBaseUrl: process.env.SIE_BASE_URL ?? "https://api.superlinked.com",
    fireworksApiKey: process.env.FIREWORKS_API_KEY ?? "",
    fireworksBaseUrl: process.env.FIREWORKS_BASE_URL ?? "https://api.fireworks.ai/inference/v1",
    fireworksModel: process.env.FIREWORKS_MODEL ?? "auto",
  };
}

export function allowedHosts(env: EnvConfig): string[] {
  const hosts: string[] = [];
  for (const url of [env.sieBaseUrl, env.lebrelBaseUrl, env.fireworksBaseUrl]) {
    try {
      hosts.push(new URL(url).hostname);
    } catch {
      // ignore malformed; guard will deny the call
    }
  }
  return [...new Set(hosts)];
}
