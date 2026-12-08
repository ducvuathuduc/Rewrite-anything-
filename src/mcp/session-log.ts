// MCP_Server session Audit_Log (task 15.1; Requirements 13.4, 32.7).
//
// One Audit_Log per MCP_Server process: `<runsDir>/<sessionId>/audit.jsonl`,
// the SHA-256 hash-chained JSONL of `src/audit.ts`. The server appends one
// "tool_call" entry for every tool call before it sends the response, also for
// a call that failed validation, was denied, or returned an error. The entry
// holds the tool name, the Guard decision and rule id of each proposed action,
// and the result status, so `audit_verify` over the file reports an unbroken
// chain. The engine runs of the same session append their own events
// (guard_decision, verdict, refusal, toolchain versions) to the same file.
//
// Redaction: `AuditLog.append` passes every detail value through
// `redactValue` (src/redact.ts) with the key values Secret_Scan reads from the
// environment or `.env`, and replaces authorization and API-key header values,
// before it hashes and writes the line (Requirement 32.7).

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { AuditLog } from "../audit.js";

/** Audit_Log `engine` field of the MCP_Server's own entries. */
export const MCP_ENGINE = "mcp";

/** Result status of one tool call, as the response and the Audit_Log name it. */
export type ToolStatus = "ok" | "refused" | "invalid arguments" | "not found" | "denied" | "approval required" | "error";

/** One action a tool call proposed, with the Guard's answer. */
export interface ProposedAction {
  /** One-line description (`describeAction` in src/engine/sandbox.ts). */
  action: string;
  kind: string;
  decision: "allowed" | "needs-approval" | "denied";
  ruleId: string;
}

export interface SessionEntry {
  tool: string;
  status: ToolStatus;
  actions: readonly ProposedAction[];
  /** Rule id of the action that blocked the call (denied / approval required). */
  ruleId?: string;
  /** Approval fields found in the arguments and ignored (Requirement 13.9). */
  ignoredApprovalFields?: readonly string[];
  /** Fields or items named by a validation or not-found error. */
  fields?: readonly string[];
  verdict?: string;
  divergenceCount?: number;
  reportPath?: string;
}

/** A run id for this process: letters, digits and `-`, as `Sandbox.open` requires. */
export function newSessionId(now: Date = new Date()): string {
  return `mcp-${now.getTime().toString(36)}-${randomBytes(3).toString("hex")}`;
}

export class SessionLog {
  readonly sessionId: string;
  readonly audit: AuditLog;

  /** Opens `<runsDir>/<sessionId>/audit.jsonl`. `keyValues` default: the keys Secret_Scan reads (env, then `.env`). */
  constructor(runsDir: string, sessionId: string = newSessionId(), keyValues?: string[]) {
    this.sessionId = sessionId;
    const file = join(runsDir, sessionId, "audit.jsonl");
    this.audit = keyValues === undefined ? new AuditLog(file, sessionId) : new AuditLog(file, sessionId, keyValues);
  }

  get filePath(): string {
    return this.audit.filePath;
  }

  /** Appends the tool call's entry. Called before the response is sent. */
  record(entry: SessionEntry): void {
    const detail: Record<string, unknown> = {
      tool: entry.tool,
      status: entry.status,
      actions: entry.actions.map((a) => ({ action: a.action, kind: a.kind, decision: a.decision, ruleId: a.ruleId })),
    };
    if (entry.ruleId !== undefined) detail.ruleId = entry.ruleId;
    if (entry.ignoredApprovalFields !== undefined && entry.ignoredApprovalFields.length > 0) detail.ignoredApprovalFields = [...entry.ignoredApprovalFields];
    if (entry.fields !== undefined && entry.fields.length > 0) detail.fields = [...entry.fields];
    if (entry.verdict !== undefined) detail.verdict = entry.verdict;
    if (entry.divergenceCount !== undefined) detail.divergenceCount = entry.divergenceCount;
    if (entry.reportPath !== undefined) detail.reportPath = entry.reportPath;
    this.audit.append(MCP_ENGINE, "tool_call", detail);
  }
}
