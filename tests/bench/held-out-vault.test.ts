/**
 * Held_Out_Trace vault (task 23.4): AES-256-GCM seal and open, the Codex
 * process check, the plaintext lifetime of `withHeldOutTrace`, verification
 * through the vault, and the vault key never loaded from .env by loadDotEnv.
 * Keys are built at runtime; no real key is read.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BenchPaths, benchPaths, buildManifest, fileDigest, verifyManifest } from "../../src/bench/held-out.js";
import {
  HELDOUT_KEY_ENV,
  VaultError,
  isCodexProcess,
  liveCodexProcesses,
  openBytes,
  openTrace,
  parseHeldOutKey,
  scoringDir,
  sealBytes,
  sealTrace,
  vaultFile,
  withHeldOutTrace,
  withoutHeldOutKey,
} from "../../src/bench/held-out-vault.js";
import { loadDotEnv } from "../../src/config.js";

let root: string;
let paths: BenchPaths;
let key: Buffer;
const none = () => [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-vault-"));
  paths = benchPaths(root);
  key = randomBytes(32);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("seal and open", () => {
  it("round-trips any bytes and opens only with the same key and task id", () => {
    // **Validates: Requirements 19.4, 20.3**
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 4096 }), fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,20}$/), (bytes, id) => {
        const sealed = sealBytes(id, bytes, key);
        expect(Buffer.compare(openBytes(id, sealed, key), Buffer.from(bytes))).toBe(0);
        expect(() => openBytes(`${id}x`, sealed, key)).toThrow(VaultError);
        expect(() => openBytes(id, sealed, randomBytes(32))).toThrow(VaultError);
      }),
      { numRuns: 50 },
    );
  });

  it("rejects a damaged file and a malformed key without echoing it", () => {
    const sealed = sealBytes("t1", Buffer.from("trace"), key);
    sealed[sealed.length - 1] ^= 1;
    expect(() => openBytes("t1", sealed, key)).toThrow(/does not open/);
    expect(() => parseHeldOutKey("abc123secret")).toThrow(/64 hex/);
    expect(() => parseHeldOutKey("abc123secret")).not.toThrow(/abc123secret/);
  });

  it("stores no plaintext in the sealed file", () => {
    const text = "held-out entry line with a distinctive marker";
    sealTrace(paths, "t1", Buffer.from(text), key);
    expect(readFileSync(vaultFile(paths, "t1")).includes(Buffer.from("distinctive"))).toBe(false);
    expect(openTrace(paths, "t1", key).toString("utf8")).toBe(text);
  });
});

describe("Codex process check", () => {
  it("recognises the Codex CLI by image name or by the npm package path", () => {
    expect(isCodexProcess({ pid: 1, name: "codex.exe", commandLine: "" })).toBe(true);
    expect(isCodexProcess({ pid: 1, name: "codex-windows-sandbox-service.exe", commandLine: "" })).toBe(true);
    expect(isCodexProcess({ pid: 1, name: "node.exe", commandLine: "node C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js exec" })).toBe(true);
    expect(isCodexProcess({ pid: 1, name: "node.exe", commandLine: "node dist/cli.js" })).toBe(false);
    expect(isCodexProcess({ pid: 1, name: "vscode.exe", commandLine: "" })).toBe(false);
  });

  it("refuses when the process list cannot be read", () => {
    expect(() =>
      liveCodexProcesses(() => {
        throw new Error("denied");
      }),
    ).toThrow(/process list could not be read/);
  });
});

describe("withHeldOutTrace", () => {
  it("gives a plaintext file only inside the callback and deletes it afterwards, also on a throw", async () => {
    sealTrace(paths, "t1", Buffer.from("trace text"), key);
    let seen = "";
    const text = await withHeldOutTrace("t1", (file) => {
      seen = file;
      return readFileSync(file, "utf8");
    }, { paths, key, listProcesses: none, expectedDigest: fileDigest("trace text") });
    expect(text).toBe("trace text");
    expect(existsSync(seen)).toBe(false);
    await expect(
      withHeldOutTrace("t1", (file) => {
        seen = file;
        throw new Error("boom");
      }, { paths, key, listProcesses: none }),
    ).rejects.toThrow("boom");
    expect(existsSync(seen)).toBe(false);
    expect(readdirSync(scoringDir(paths))).toEqual([]);
  });

  it("refuses before decrypting while a Codex process is alive, and on a digest mismatch", async () => {
    sealTrace(paths, "t1", Buffer.from("trace text"), key);
    const live = () => [{ pid: 4242, name: "codex.exe", commandLine: "codex exec" }];
    await expect(withHeldOutTrace("t1", () => 1, { paths, key, listProcesses: live })).rejects.toThrow(/Codex CLI process/);
    expect(existsSync(scoringDir(paths))).toBe(false);
    await expect(withHeldOutTrace("t1", () => 1, { paths, key, listProcesses: none, expectedDigest: "0".repeat(64) })).rejects.toThrow(/manifest states/);
  });

  it("needs the key from the environment when none is given", async () => {
    sealTrace(paths, "t1", Buffer.from("x"), key);
    const saved = process.env[HELDOUT_KEY_ENV];
    delete process.env[HELDOUT_KEY_ENV];
    try {
      await expect(withHeldOutTrace("t1", () => 1, { paths, listProcesses: none })).rejects.toThrow(/is not set/);
      process.env[HELDOUT_KEY_ENV] = key.toString("hex");
      await expect(withHeldOutTrace("t1", () => 7, { paths, listProcesses: none })).resolves.toBe(7);
    } finally {
      if (saved === undefined) delete process.env[HELDOUT_KEY_ENV];
      else process.env[HELDOUT_KEY_ENV] = saved;
    }
  });
});

describe("key handling", () => {
  it("withoutHeldOutKey drops the key from a child environment", () => {
    const env = withoutHeldOutKey({ PATH: "p", [HELDOUT_KEY_ENV]: "k" });
    expect(env).toEqual({ PATH: "p" });
  });

  it("loadDotEnv never loads the vault key", () => {
    const name = "TWINPORT_VAULT_TEST_OTHER";
    writeFileSync(join(root, ".env"), `${name}=1\n${HELDOUT_KEY_ENV}=${"a".repeat(64)}\n`);
    const saved = process.env[HELDOUT_KEY_ENV];
    delete process.env[HELDOUT_KEY_ENV];
    try {
      loadDotEnv(root);
      expect(process.env[name]).toBe("1");
      expect(process.env[HELDOUT_KEY_ENV]).toBeUndefined();
    } finally {
      delete process.env[name];
      if (saved !== undefined) process.env[HELDOUT_KEY_ENV] = saved;
    }
  });
});

describe("verifyManifest through the vault", () => {
  it("verifies sealed traces decrypted in memory and reports a reader failure as a problem", () => {
    const reader = (id: string): Uint8Array | undefined => {
      if (id === "bad") throw new VaultError("does not open");
      return undefined;
    };
    const m = buildManifest(["bad", "gone"], new Map([["bad", "a".repeat(64)], ["gone", "b".repeat(64)]]));
    const r = verifyManifest(m, paths, ["bad", "gone"], undefined, reader);
    expect(r.verified).toEqual([]);
    expect(Object.fromEntries(r.problems.map((p) => [p.id, p.problem]))).toEqual({ bad: "does not open", gone: "private trace file not found" });
  });
});
