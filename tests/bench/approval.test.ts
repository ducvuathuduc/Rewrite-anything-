import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  approvalMatches,
  effectiveApproval,
  loadOwnerApproval,
  loadPriceTable,
  validateOwnerApproval,
  validatePriceTable,
} from "../../src/bench/approval.js";

// Task 23.1: the committed Owner approval record and price table (Requirements 20.5, 20.10).

const ROOT = join(import.meta.dirname, "..", "..");
const APPROVAL = join(ROOT, "bench", "owner-approval.json");
const PRICES = join(ROOT, "bench", "prices.json");
const DRIVER = { codingAgent: "codex", model: "gpt-6.2-sol", reasoningEffort: "high" };

describe("committed bench/owner-approval.json", () => {
  const a = loadOwnerApproval(APPROVAL);

  it("names the approved driver and caps", () => {
    expect(a.codingAgent.name).toBe("codex");
    expect(a.codingAgent.version).toBe("0.172.0");
    expect(a.model).toBe("gpt-6.2-sol");
    expect(a.reasoningEffort).toBe("high");
    expect(a.spendingCap.runCountCap).toBe(400);
    expect(a.mergeGateDeadline).toBe("2026-12-08T23:59:59Z");
    expect(a.approval.approvedBy).toBe("Owner");
    expect(a.approval.quote).toBe("rồi nhanh đi em");
  });

  it("matches the configured driver", () => {
    expect(approvalMatches(a, DRIVER)).toEqual([]);
  });

  it("points at the committed price table", () => {
    expect(a.priceTable).toBe("bench/prices.json");
    expect(loadPriceTable(join(ROOT, a.priceTable)).models[a.model]?.label).toBe("estimated");
  });
});

describe("validateOwnerApproval", () => {
  const good = loadOwnerApproval(APPROVAL);

  it("rejects a missing record and a missing plan or zero Run-count cap", () => {
    expect(validateOwnerApproval(null)).not.toEqual([]);
    expect(validateOwnerApproval({ ...good, spendingCap: { ...good.spendingCap, plan: "" } })).toContain("subscription spendingCap needs a plan name");
    expect(validateOwnerApproval({ ...good, spendingCap: { ...good.spendingCap, runCountCap: 0 } })).toContain("subscription spendingCap needs a Run-count cap greater than 0");
  });

  it("accepts a cost cap only when greater than 0", () => {
    const cost = (usd: number | null) => ({ ...good, amendments: undefined, spendingCap: { kind: "cost", plan: null, runCountCap: null, costCapUsd: usd } });
    expect(validateOwnerApproval(cost(50))).toEqual([]);
    expect(validateOwnerApproval(cost(0))).toContain("cost spendingCap needs costCapUsd greater than 0");
  });

  it("requires a UTC deadline earlier than 9 Dec 2026", () => {
    expect(validateOwnerApproval({ ...good, mergeGateDeadline: "2026-12-09T00:00:00Z" })).toEqual(["mergeGateDeadline must be earlier than 2026-12-09T00:00:00Z"]);
    expect(validateOwnerApproval({ ...good, mergeGateDeadline: "2026-12-08 23:59" })).toEqual(["mergeGateDeadline must be a UTC instant YYYY-MM-DDTHH:MM:SSZ"]);
  });

  it("property: approvalMatches fails whenever any configured field differs", () => {
    const field = fc.constantFrom("codingAgent", "model", "reasoningEffort");
    fc.assert(
      fc.property(field, fc.string({ minLength: 1 }), (key, value) => {
        fc.pre(value !== DRIVER[key as keyof typeof DRIVER]);
        expect(approvalMatches(good, { ...DRIVER, [key]: value }).length).toBe(1);
      }),
    );
  });
});

describe("validatePriceTable", () => {
  const good = loadPriceTable(PRICES);

  it("requires the estimated label and an https source", () => {
    expect(validatePriceTable({ ...good, label: "exact" })).toContain('price table label must be "estimated"');
    expect(validatePriceTable({ ...good, source: { url: "http://x", fetchedAt: "2026-12-09" } })).toContain("source needs an https url and a fetchedAt date YYYY-MM-DD");
  });

  it("allows null prices only under the 'not published' label", () => {
    const entry = { label: "not published", inputPerMTok: null, cachedInputPerMTok: null, outputPerMTok: null };
    expect(validatePriceTable({ ...good, models: { x: entry } })).toEqual([]);
    expect(validatePriceTable({ ...good, models: { x: { ...entry, label: "estimated" } } })).toHaveLength(3);
  });
});

describe("approval amendments", () => {
  const good = loadOwnerApproval(APPROVAL);
  const amendment = good.amendments![0]!;
  const withAmendment = (patch: Record<string, unknown>) => ({ ...good, amendments: [{ ...amendment, ...patch }] });

  it("committed record keeps the original fields and carries the Owner's verbatim quotes", () => {
    expect(good.approval.quote).toBe("rồi nhanh đi em");
    expect(amendment.quotes).toEqual(["duyệt em", "là sao , cái này em nghĩ rồi quyết định chứ sao anh biết nhỉ"]);
    expect(amendment).toMatchObject({ date: "2026-12-09", approvedBy: "Owner", model: "gpt-6.2-sol", reasoningEffort: "high" });
    expect(amendment.spendingCap.runCountCap).toBe(400);
  });

  it("effective deadline is the latest amendment's deadline", () => {
    expect(effectiveApproval(good).mergeGateDeadline).toBe("2026-12-09T16:30:00Z");
    expect(effectiveApproval({ ...good, amendments: undefined }).mergeGateDeadline).toBe("2026-12-08T23:59:59Z");
    const second = { ...amendment, mergeGateDeadline: "2026-12-09T17:00:00Z", spendingCap: { ...amendment.spendingCap, runCountCap: 300 } };
    const two = { ...good, amendments: [amendment, second] };
    expect(validateOwnerApproval(two)).toEqual([]);
    expect(effectiveApproval(two).mergeGateDeadline).toBe("2026-12-09T17:00:00Z");
    expect(effectiveApproval(two).spendingCap.runCountCap).toBe(300);
  });

  it("rejects an amendment that changes the agent, model, effort or cap, or has no quote", () => {
    expect(validateOwnerApproval(withAmendment({ model: "other" }))).toContain("amendments[0].model must equal the approved model");
    expect(validateOwnerApproval(withAmendment({ reasoningEffort: "medium" }))).toContain("amendments[0].reasoningEffort must equal the approved reasoning effort");
    expect(validateOwnerApproval(withAmendment({ codingAgent: { name: "codex", version: "0.173.0" } }))).toContain("amendments[0].codingAgent must equal the approved Coding_Agent name and version");
    expect(validateOwnerApproval(withAmendment({ spendingCap: { ...amendment.spendingCap, runCountCap: 401 } }))).toContain("amendments[0].spendingCap.runCountCap must be greater than 0 and at most the approved cap");
    expect(validateOwnerApproval(withAmendment({ quotes: [] }))).toContain("amendments[0].quotes must hold at least one verbatim Owner quote");
    expect(validateOwnerApproval(withAmendment({ approvedBy: "Kiro" }))).toContain('amendments[0].approvedBy must be "Owner"');
    expect(validateOwnerApproval({ ...good, amendments: [] })).toContain("amendments must be a non-empty array when present");
  });

  it("rejects a deadline that moves backwards or reaches the hackathon end", () => {
    expect(validateOwnerApproval(withAmendment({ mergeGateDeadline: "2026-12-08T12:00:00Z" }))).toContain("amendments[0].mergeGateDeadline must be later than the deadline it replaces");
    expect(validateOwnerApproval(withAmendment({ mergeGateDeadline: "2026-12-09T18:30:00Z" }))).toContain("amendments[0].mergeGateDeadline must be earlier than 2026-12-09T18:30:00Z");
    expect(validateOwnerApproval(withAmendment({ mergeGateDeadline: "2026-12-09 16:30" }))).toContain("amendments[0].mergeGateDeadline must be a UTC instant YYYY-MM-DDTHH:MM:SSZ");
  });

  it("original deadline stays strict even with an amendment", () => {
    expect(validateOwnerApproval({ ...good, mergeGateDeadline: "2026-12-09T00:00:00Z" })).toContain("mergeGateDeadline must be earlier than 2026-12-09T00:00:00Z");
  });
});
