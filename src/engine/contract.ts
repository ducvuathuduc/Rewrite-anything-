// Input contract: which argument types each parameter of a Unit accepts.
//
// The Fuzzer and the held-out recorder call untyped (dynamic) source Units
// with every scalar type (null, bool, int, float, str). A port to a typed
// target is told to use the Type_Map types, so a `str` sent to an `int64`
// parameter is not something the port promised to handle. Counting it as a
// Divergence measures the oracle, not the port.
//
// The contract of each parameter is inferred, strongest evidence first:
//
//   1. the run configuration (`contracts[<unit>].params[<name>]`), explicit;
//   2. a typed source signature (an annotation, a TypeScript type);
//   3. for an untyped parameter: the types seen in Real_Inputs (fixture,
//      harvested test calls, real entries of the Trace_File), widened by the
//      types the port's own signature names for that parameter;
//   4. for an untyped parameter with no Real_Input: the port signature's types;
//   5. nothing known: every type is in contract ("any").
//
// A Case with an argument outside its parameter's contract is "outside
// contract": the gate and the scorer count it separately and it never fails a
// verdict. `preserveTypes` (config, or `--strict-types`) turns the rule off for
// a Unit whose contract says dynamic types must be preserved: then every Case
// is in contract and gates as before.
//
// Language-neutral: the port signature arrives as Canonical tags from
// `./port-signature.ts`.

import type { Canonical, CanonicalTag } from "./canonical.js";
import type { CanonicalType, UnitSignature } from "./types.js";

/** Where a parameter's accepted types came from. */
export type ContractSource = "config" | "signature" | "real inputs" | "port signature" | "none";

export interface ParamContract {
  position: number;
  name: string;
  /** Accepted top-level Canonical tags, sorted; "any" when nothing restricts the parameter. */
  accepts: CanonicalTag[] | "any";
  from: ContractSource[];
}

export interface InputContract {
  params: ParamContract[];
  /** True when the contract keeps dynamic types: no Case is outside it. */
  preserveTypes: boolean;
}

/** Per-Unit contract settings from the run configuration. */
export interface ContractConfig {
  /** Dynamic types are part of the contract: every Case gates. */
  preserveTypes?: boolean;
  /** Accepted tags per parameter name, overriding the inferred ones. */
  params?: Record<string, CanonicalTag[]>;
}

/** One port parameter as `./port-signature.ts` reads it: tags it accepts, or "any" for a dynamic type. */
export interface PortParam {
  name: string;
  accepts: CanonicalTag[] | "any";
}

/** The type the Python adapter gives an un-annotated parameter. */
const DYNAMIC_SCALARS: readonly CanonicalTag[] = ["bool", "float", "int", "null", "str"];

/** Top-level tags of a Canonical type (a union is flattened). */
export function typeTags(t: CanonicalType): CanonicalTag[] {
  if (t.t === "union") return [...new Set(t.of.flatMap(typeTags))].sort();
  return [t.t as CanonicalTag];
}

/** True when the signature gives a parameter no real type: listed as untyped, or the dynamic scalar union. */
export function isUntypedParam(signature: UnitSignature, name: string, type: CanonicalType): boolean {
  if (signature.untyped?.includes(name)) return true;
  const tags = typeTags(type);
  return tags.length === DYNAMIC_SCALARS.length && DYNAMIC_SCALARS.every((t) => tags.includes(t));
}

const sorted = (tags: Iterable<CanonicalTag>): CanonicalTag[] => [...new Set(tags)].sort();

/** Infers the input contract of a Unit (see the header). */
export function inferContract(opts: {
  signature: UnitSignature;
  realCases?: readonly (readonly Canonical[])[];
  portParams?: readonly PortParam[];
  config?: ContractConfig;
}): InputContract {
  const { signature } = opts;
  const preserveTypes = opts.config?.preserveTypes === true;
  const params: ParamContract[] = signature.params.map((p, position) => {
    const configured = opts.config?.params?.[p.name];
    if (configured !== undefined) return { position, name: p.name, accepts: sorted(configured), from: ["config"] };
    if (!isUntypedParam(signature, p.name, p.type)) return { position, name: p.name, accepts: typeTags(p.type), from: ["signature"] };
    const seen = new Set<CanonicalTag>();
    for (const args of opts.realCases ?? []) {
      const a = args[position];
      if (a !== undefined) seen.add(a.t);
    }
    const port = opts.portParams?.[position];
    const portTags = port === undefined || port.accepts === "any" ? undefined : port.accepts;
    if (seen.size > 0) {
      const from: ContractSource[] = ["real inputs"];
      if (portTags !== undefined) {
        for (const t of portTags) seen.add(t);
        from.push("port signature");
      }
      return { position, name: p.name, accepts: sorted(seen), from };
    }
    if (portTags !== undefined) return { position, name: p.name, accepts: sorted(portTags), from: ["port signature"] };
    return { position, name: p.name, accepts: "any", from: ["none"] };
  });
  return { params, preserveTypes };
}

/** Why one Case is outside the contract. */
export interface OutsideReason {
  position: number;
  name: string;
  /** Tag of the argument value. */
  got: CanonicalTag;
  accepts: CanonicalTag[];
}

/** The first argument outside its parameter's contract, or undefined when the Case is in contract. */
export function outsideContract(contract: InputContract, args: readonly Canonical[]): OutsideReason | undefined {
  if (contract.preserveTypes) return undefined;
  for (const p of contract.params) {
    if (p.accepts === "any") continue;
    const a = args[p.position];
    if (a === undefined) continue;
    if (!p.accepts.includes(a.t)) return { position: p.position, name: p.name, got: a.t, accepts: p.accepts };
  }
  return undefined;
}

/** Splits items by whether their Case is in contract. */
export function splitByContract<T>(contract: InputContract, items: readonly T[], argsOf: (t: T) => readonly Canonical[]): { inside: T[]; outside: T[] } {
  const inside: T[] = [];
  const outside: T[] = [];
  for (const it of items) (outsideContract(contract, argsOf(it)) === undefined ? inside : outside).push(it);
  return { inside, outside };
}

/** True when the contract restricts at least one parameter. */
export function contractRestricts(contract: InputContract): boolean {
  return !contract.preserveTypes && contract.params.some((p) => p.accepts !== "any");
}

/** One line per parameter, for reports: `year: int (real inputs)`. */
export function contractText(contract: InputContract): string {
  if (contract.preserveTypes) return "dynamic types preserved (every Case gates)";
  if (contract.params.length === 0) return "no parameters";
  return contract.params.map((p) => `${p.name}: ${p.accepts === "any" ? "any" : p.accepts.join("|")} (${p.from.join(" + ")})`).join("; ");
}

/** Short text of why a Case is outside: `year got str, contract int`. */
export function outsideText(r: OutsideReason): string {
  return `${r.name} got ${r.got}, contract ${r.accepts.join("|")}`;
}

/** What a report says about the contract and the Cases outside it. */
export interface ContractSummary {
  text: string;
  params: ParamContract[];
  preserveTypes: boolean;
  /** Replayed Case runs outside the contract (not gated). */
  outsideCases: number;
  /** Of those, the ones whose target outcome differs from the source (shown, never gated). */
  outsideDiffering: number;
  /** Up to three examples: input and why it is outside. */
  examples: { args: Canonical[]; reason: string }[];
}
