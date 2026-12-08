/**
 * Audit log — append-only JSONL with a SHA-256 hash chain.
 *
 * One event per line. No updates, no deletes. The hash of each line chains
 * to the previous line, so tampering is visible: `verifyChain()` recomputes
 * every hash and reports the first broken link.
 *
 * Event types: tool_call, guard_decision, approval, verdict, sie_call,
 * llm_call, refusal, run_start, run_done.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { currentKeyValues } from "./config.js";
import { redactValue } from "./redact.js";

export type AuditEventType =
  | "tool_call"
  | "guard_decision"
  | "approval"
  | "verdict"
  | "sie_call"
  | "llm_call"
  | "refusal"
  | "run_start"
  | "run_done";

export interface AuditEvent {
  ts: string;
  runId: string;
  engine: string;
  type: AuditEventType;
  detail: Record<string, unknown>;
  /** SHA-256 chain hash of (prevHash + canonical line without hash). */
  hash: string;
}

const GENESIS = "0".repeat(64);

function canonical(event: Omit<AuditEvent, "hash">): string {
  return JSON.stringify({
    ts: event.ts,
    runId: event.runId,
    engine: event.engine,
    type: event.type,
    detail: event.detail,
  });
}

export function chainHash(prevHash: string, event: Omit<AuditEvent, "hash">): string {
  return createHash("sha256").update(prevHash + canonical(event)).digest("hex");
}

export class AuditLog {
  readonly filePath: string;
  private lastHash: string;
  private readonly keyValues: string[];

  /** `keyValues` are the key values redacted from every event detail;
   *  default: the SIE, Fireworks and Lebrel keys from env / .env. */
  constructor(filePath: string, readonly runId: string, keyValues: string[] = currentKeyValues()) {
    this.filePath = filePath;
    this.keyValues = keyValues;
    mkdirSync(dirname(filePath), { recursive: true });
    if (existsSync(filePath)) {
      const lines = readFileSync(filePath, "utf-8").trim().split("\n").filter(Boolean);
      const last = lines.length > 0 ? (JSON.parse(lines[lines.length - 1]) as AuditEvent) : undefined;
      this.lastHash = last?.hash ?? GENESIS;
    } else {
      this.lastHash = GENESIS;
    }
  }

  append(engine: string, type: AuditEventType, detail: Record<string, unknown>): AuditEvent {
    // Redact before hashing: the hash covers exactly the bytes written, so
    // verifyChain() still recomputes every link from the file.
    const event: Omit<AuditEvent, "hash"> = {
      ts: new Date().toISOString(),
      runId: this.runId,
      engine,
      type,
      detail: redactValue(detail, this.keyValues),
    };
    const hash = chainHash(this.lastHash, event);
    const full: AuditEvent = { ...event, hash };
    appendFileSync(this.filePath, JSON.stringify(full) + "\n");
    this.lastHash = hash;
    return full;
  }

  /** Re-reads the file and verifies every chain hash. Returns the first
   *  broken line number (1-based), or null when the chain is intact. */
  static verifyChain(filePath: string): { ok: boolean; brokenLine: number | null; lines: number } {
    const raw = readFileSync(filePath, "utf-8").trim();
    if (raw === "") return { ok: true, brokenLine: null, lines: 0 };
    const lines = raw.split("\n");
    let prev = GENESIS;
    for (let i = 0; i < lines.length; i++) {
      let parsed: AuditEvent;
      try {
        parsed = JSON.parse(lines[i]) as AuditEvent;
      } catch {
        // A changed byte that breaks the JSON is a broken link, not a crash.
        return { ok: false, brokenLine: i + 1, lines: lines.length };
      }
      const { hash, ...rest } = parsed;
      if (chainHash(prev, rest) !== hash) {
        return { ok: false, brokenLine: i + 1, lines: lines.length };
      }
      prev = hash;
    }
    return { ok: true, brokenLine: null, lines: lines.length };
  }

  static readAll(filePath: string): AuditEvent[] {
    const raw = readFileSync(filePath, "utf-8").trim();
    if (raw === "") return [];
    return raw.split("\n").map((l) => JSON.parse(l) as AuditEvent);
  }
}
