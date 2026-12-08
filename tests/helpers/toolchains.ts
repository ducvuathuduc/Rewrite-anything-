// Locates the Python 3 and Go toolchains the harness tests need (task 4.5;
// Requirement 11.7). A missing toolchain is an error that names it: the tests
// that need it fail with that message and are never skipped.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach } from "vitest";

/** Thrown when a toolchain a test needs cannot be found. */
export class MissingToolchainError extends Error {
  constructor(
    readonly toolchain: string,
    tried: readonly string[],
  ) {
    super(`missing toolchain: ${toolchain} (tried ${tried.join(", ")})`);
    this.name = "MissingToolchainError";
  }
}

let python: string | MissingToolchainError | undefined;
let go: string | MissingToolchainError | undefined;

/**
 * Absolute path of a Python 3 interpreter (`sys.executable`). Tries
 * `PYTHON` from the environment, then `python`, `py -3` and `python3`.
 */
export function findPython(): string {
  if (python === undefined) {
    const candidates: [string, string[]][] = [];
    const configured = (process.env.PYTHON ?? "").trim();
    if (configured !== "") candidates.push([configured, []]);
    candidates.push(["python", []], ["py", ["-3"]], ["python3", []]);
    const tried: string[] = [];
    for (const [cmd, pre] of candidates) {
      tried.push([cmd, ...pre].join(" "));
      const res = spawnSync(cmd, [...pre, "-c", "import sys; print(sys.version_info[0], sys.executable)"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 30_000,
      });
      const m = /^3 (.+)$/.exec(res.stdout?.trim() ?? "");
      if (res.status === 0 && m) {
        python = m[1]!;
        break;
      }
    }
    if (python === undefined) python = new MissingToolchainError("python (Python 3)", tried);
  }
  if (python instanceof Error) throw python;
  return python;
}

/**
 * Path of a working Go toolchain. Tries `GO_BIN` from the environment, the
 * per-user install under `~/.local/go/bin`, then `go` on PATH.
 */
export function findGo(): string {
  if (go === undefined) {
    const exe = process.platform === "win32" ? "go.exe" : "go";
    const candidates: string[] = [];
    const configured = (process.env.GO_BIN ?? "").trim();
    if (configured !== "") candidates.push(configured);
    const local = join(homedir(), ".local", "go", "bin", exe);
    if (existsSync(local)) candidates.push(local);
    candidates.push("go");
    for (const cmd of candidates) {
      const res = spawnSync(cmd, ["version"], { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status === 0 && /^go version /.test(res.stdout ?? "")) {
        go = cmd;
        break;
      }
    }
    if (go === undefined) go = new MissingToolchainError("go (set GO_BIN)", candidates);
  }
  if (go instanceof Error) throw go;
  return go;
}

/**
 * Runs `setup` once for the enclosing `describe` (finding the toolchain,
 * building a binary). If it throws, every test of the block fails with that
 * error, naming the missing toolchain; vitest would otherwise mark the tests
 * of a block whose `beforeAll` failed as skipped (Requirement 11.7).
 */
export function requireToolchain(setup: () => void, timeoutMs?: number): void {
  let failure: unknown;
  beforeAll(() => {
    try {
      setup();
    } catch (e) {
      failure = e;
    }
  }, timeoutMs);
  beforeEach(() => {
    if (failure !== undefined) throw failure;
  });
}
