/**
 * MCP_Server secret transcript test (task 15.3; Requirements 13.5, 13.6, 32.7).
 *
 * Starts `src/mcp/main.ts` over stdio with the SDK client and fake key values
 * planted in the server environment (SIE, Fireworks, StepFun), plus a `.env`
 * and `.env.local` holding the same values in a temp directory. It then asks
 * the server to read those files (and the repo's own `.env`) through every
 * form the Guard must catch: absolute, `..` segments, other letter case,
 * forward slashes, relative to the server's working directory. Each call must
 * be denied under G-DENY-5 with no file content.
 *
 * The full session transcript is recorded: every JSON-RPC message the client
 * sends (server stdin) and receives (server stdout), plus the server's stderr.
 * That transcript and the session Audit_Log are passed through Secret_Scan's
 * own scanner (`scanText` of scripts/secret-scan.ts) with the planted values as
 * known key values (and any real key value from the environment or `.env`),
 * and must give zero findings.
 *
 * Every fake value is built at runtime from random bytes, so the source holds
 * no key-like literal and `npm run secret-scan` stays clean.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Transport, TransportSendOptions } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type KeyValue, readKeySource } from "../../scripts/lib/key-source.js";
import { scanText } from "../../scripts/secret-scan.js";

const ROOT = resolve(__dirname, "..", "..");

// --- planted fake key values (runtime only; shaped like real keys so the
// --- pattern checks would also fire on a leak) -------------------------------
const hex = (n: number) => randomBytes(n).toString("hex");
const PLANTED: KeyValue[] = [
  { name: "SIE_API_KEY", value: ["sie", hex(20)].join("") },
  { name: "FIREWORKS_API_KEY", value: ["fw", "_", hex(20)].join("") },
  { name: "STEPFUN_API_KEY", value: ["sk", "-", hex(20)].join("") },
];
/** A line of the planted `.env` that is not a key, to prove no file content comes back. */
const MARKER = ["twinport", "env", "marker", hex(6)].join("-");

// --- local recording client (tests/helpers/mcp-client.ts is another task's) --
type Recorded = { dir: ">" | "<" | "!"; text: string };

/** Wraps a transport and records every message in both directions. */
class RecordingTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  constructor(
    private readonly inner: StdioClientTransport,
    private readonly log: Recorded[],
  ) {}

  async start(): Promise<void> {
    this.inner.onmessage = (m: JSONRPCMessage) => {
      this.log.push({ dir: "<", text: JSON.stringify(m) });
      this.onmessage?.(m);
    };
    this.inner.onerror = (e: Error) => this.onerror?.(e);
    this.inner.onclose = () => this.onclose?.();
    await this.inner.start();
  }

  async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    this.log.push({ dir: ">", text: JSON.stringify(message) });
    await this.inner.send(message, options);
  }

  async close(): Promise<void> {
    await this.inner.close();
  }
}

interface Session {
  client: Client;
  transcript: Recorded[];
  close(): Promise<void>;
}

async function startRecordedServer(runsDir: string, env: Record<string, string>): Promise<Session> {
  const transcript: Recorded[] = [];
  const inner = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", join(ROOT, "src", "mcp", "main.ts"), "--runs-dir", runsDir],
    cwd: ROOT,
    env,
    stderr: "pipe",
  });
  inner.stderr?.on("data", (d: Buffer) => transcript.push({ dir: "!", text: d.toString("utf8") }));
  const client = new Client({ name: "secrets-test", version: "0.0.0" });
  await client.connect(new RecordingTransport(inner, transcript));
  return { client, transcript, close: () => client.close() };
}

const transcriptText = (t: readonly Recorded[]) => t.map((r) => `${r.dir} ${r.text}`).join("\n");

// ----------------------------------------------------------------------------

let runsDir: string;
let secretsDir: string;
let session: Session;
let realKeys: KeyValue[] = [];

beforeAll(async () => {
  // Real key values, if any, are only compared in memory and never printed.
  realKeys = readKeySource({ root: ROOT }).found;

  runsDir = mkdtempSync(join(tmpdir(), "twinport-mcp-secrets-runs-"));
  secretsDir = mkdtempSync(join(tmpdir(), "twinport-mcp-secrets-"));
  mkdirSync(join(secretsDir, "sub"));
  const envFile = [...PLANTED.map((k) => `${k.name}=${k.value}`), `NOTE=${MARKER}`, ""].join("\n");
  writeFileSync(join(secretsDir, ".env"), envFile);
  writeFileSync(join(secretsDir, ".env.local"), envFile);

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of PLANTED) env[k.name] = k.value;
  session = await startRecordedServer(runsDir, env);
}, 60_000);

afterAll(async () => {
  await session?.close();
  rmSync(runsDir, { recursive: true, force: true });
  rmSync(secretsDir, { recursive: true, force: true });
});

type Call = { name: string; arguments: Record<string, unknown> };

/** Denied-read calls: each names a secret file through a different path form. */
function deniedReads(): Call[] {
  const d = secretsDir;
  const fwd = d.replace(/\\/g, "/");
  return [
    { name: "audit_verify", arguments: { auditPath: join(d, ".env") } }, // absolute
    { name: "audit_verify", arguments: { auditPath: `${d}${sep}sub${sep}..${sep}.env` } }, // `..` segment
    { name: "audit_verify", arguments: { auditPath: join(d, ".ENV") } }, // letter case
    { name: "parity_report", arguments: { reportPath: join(d, ".Env.Local") } }, // case, .env.local
    { name: "parity_report", arguments: { reportPath: `${fwd}/sub/../.env.local` } }, // forward slashes + `..`
    { name: "audit_verify", arguments: { auditPath: ".env" } }, // relative to the server cwd (repo root)
    { name: "audit_verify", arguments: { auditPath: "src/../.ENV" } }, // relative, `..` and case
    { name: "evidence_check", arguments: { root: join(d, "sub", "..", ".env") } }, // another tool, normalised absolute
  ];
}

describe("MCP_Server secret hygiene over stdio (Requirements 13.5, 13.6, 32.7)", () => {
  it(
    "denies every .env read form under G-DENY-5, returns no content, and Secret_Scan finds nothing in the transcript or the Audit_Log",
    async () => {
      const { client, transcript } = session;
      const calls = deniedReads();

      for (const call of calls) {
        const r = await client.callTool(call);
        const body = r.structuredContent as Record<string, unknown>;
        expect(body, JSON.stringify(call.arguments)).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });
        expect(r.isError).toBe(true);
        const wire = JSON.stringify(r);
        expect(wire).not.toContain(MARKER);
        for (const k of [...PLANTED, ...realKeys]) expect(wire.includes(k.value)).toBe(false);
      }

      // A non-denied call in the same session, and the chain check over the session Audit_Log.
      const pairs = await client.callTool({ name: "list_pairs", arguments: {} });
      expect((pairs.structuredContent as { status: string }).status).toBe("ok");
      const [sessionDir] = readdirSync(runsDir);
      const auditPath = join(runsDir, sessionDir, "audit.jsonl");
      const verify = (await client.callTool({ name: "audit_verify", arguments: { auditPath } })).structuredContent as Record<string, unknown>;
      expect(verify).toMatchObject({ status: "ok", intact: true, brokenLine: null, lines: calls.length + 1 });

      await session.close();

      const text = transcriptText(transcript);
      const audit = readFileSync(auditPath, "utf8");

      // The transcript really holds the session: requests, denials and stderr.
      expect(transcript.filter((r) => r.dir === ">").length).toBeGreaterThanOrEqual(calls.length + 3);
      expect(transcript.some((r) => r.dir === "!" && r.text.includes("listening on stdio"))).toBe(true);
      expect(text.match(/G-DENY-5/g)?.length ?? 0).toBeGreaterThanOrEqual(calls.length);
      expect(audit.split("\n").filter((l) => l.includes('"G-DENY-5"')).length).toBe(calls.length);

      // The scanner sees the planted values (so zero findings below is not vacuous).
      for (const k of PLANTED) expect(scanText(`x ${k.value} y`, PLANTED).map((f) => f.check)).toContain(`${k.name} value`);

      const keys = [...PLANTED, ...realKeys];
      expect(scanText(text, keys)).toEqual([]);
      expect(scanText(audit, keys)).toEqual([]);
      expect(text).not.toContain(MARKER);
      expect(audit).not.toContain(MARKER);
    },
    90_000,
  );
});
