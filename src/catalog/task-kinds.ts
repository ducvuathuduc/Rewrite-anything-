// Catalog source data: the task kinds, the Subagent roles, the pair-agnostic
// `port` Skill and the per-pair template parameters (Requirement 14.5, 17.1,
// 17.2). The Catalog_Generator renders one Skill per (pair x task kind), one
// `port` Skill and one Subagent per role from this data and `templates/`.

/** One Skill task kind (Requirement 17.1). */
export interface TaskKind {
  /** Name suffix: the Skill name is `<pair slug>-<slug>`. */
  readonly slug: string;
  /** Task kind in words, as Requirement 17.1 names it. */
  readonly title: string;
  /** Template file under `templates/skills/`. */
  readonly template: string;
  /**
   * True when the Skill tells the agent to create, edit or delete a file other
   * than a Trace_File, a Parity_Report or an Audit_Log entry. Such a Skill must
   * carry the Parity_Gate rule (Requirement 17.7).
   */
  readonly editsFiles: boolean;
}

/** The 9 task kinds of Requirement 17.1, in the order it lists them. */
export const TASK_KINDS: readonly TaskKind[] = Object.freeze([
  { slug: "plan-module", title: "plan a module", template: "plan-module.md.tmpl", editsFiles: false },
  { slug: "record-behavior", title: "record behavior", template: "record-behavior.md.tmpl", editsFiles: false },
  { slug: "port-unit", title: "port one unit", template: "port-unit.md.tmpl", editsFiles: true },
  { slug: "replay-fix", title: "replay and fix divergences", template: "replay-fix.md.tmpl", editsFiles: true },
  { slug: "fuzz-numeric", title: "fuzz numeric edges", template: "fuzz-numeric.md.tmpl", editsFiles: true },
  { slug: "pin-clock-locale", title: "pin clock and locale", template: "pin-clock-locale.md.tmpl", editsFiles: true },
  { slug: "map-errors", title: "map errors", template: "map-errors.md.tmpl", editsFiles: true },
  { slug: "review-port", title: "review a port", template: "review-port.md.tmpl", editsFiles: false },
  { slug: "write-patch", title: "write the Patch_Artifact", template: "write-patch.md.tmpl", editsFiles: true },
].map((k) => Object.freeze(k)));

/** The pair-agnostic `port` Skill (Requirement 14.5, 14.6). */
export const PORT_SKILL: TaskKind = Object.freeze({
  slug: "port",
  title: "port one unit end to end",
  template: "port.md.tmpl",
  editsFiles: true,
});

/** One Subagent role (Requirement 17.2). */
export interface Role {
  /** Subagent name. */
  readonly slug: string;
  /** Role in words, as Requirement 17.2 names it. */
  readonly title: string;
  /** Template file under `templates/agents/`. */
  readonly template: string;
}

/** The 6 roles of Requirement 17.2, in the order it lists them. */
export const ROLES: readonly Role[] = Object.freeze([
  { slug: "planner", title: "planner", template: "planner.md.tmpl" },
  { slug: "recorder", title: "recorder", template: "recorder.md.tmpl" },
  { slug: "porter", title: "porter", template: "porter.md.tmpl" },
  { slug: "parity-reviewer", title: "parity reviewer", template: "parity-reviewer.md.tmpl" },
  { slug: "numeric-auditor", title: "numeric auditor", template: "numeric-auditor.md.tmpl" },
  { slug: "safety-reviewer", title: "safety reviewer", template: "safety-reviewer.md.tmpl" },
].map((r) => Object.freeze(r)));

/**
 * Template parameters for one Language_Pair. Every value is plain text that a
 * Skill_Template can place with `{{key}}`. A key that a template uses and a
 * pair lacks, or leaves empty, stops the render (Requirement 17.9).
 */
export type PairParams = Readonly<Record<string, string>>;

/** One Language_Pair as the Catalog sees it. */
export interface CatalogPair {
  /** Registry name, `<source>-><target>`, as in `src/adapters/registry.ts`. */
  readonly id: string;
  /** Skill name prefix, `<source>-to-<target>`. */
  readonly slug: string;
  readonly params: PairParams;
}

/**
 * The four P0 Language_Pairs in the order Requirement 11 ships them. The
 * Deadline cut drops the last one; the generator renders whatever list it gets.
 */
export const CATALOG_PAIRS: readonly CatalogPair[] = Object.freeze([
  {
    id: "typescript->go",
    slug: "typescript-to-go",
    params: {
      source: "TypeScript",
      target: "Go",
      sourceFile: "`.ts` file",
      targetFile: "`.go` file",
      targetBuild: "go build ./... && go vet ./...",
      targetTest: "go test ./...",
      numericHazards:
        "TypeScript `number` is a 64-bit float. Go `int` division truncates, and `int` overflow wraps without an error.",
      clockHazards:
        "`new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.",
      sourceErrors: "a thrown `Error` or subclass",
      targetErrors: "a returned `error` value",
      stubMarkers: '`panic("not implemented")`, `// TODO` bodies and functions that return only zero values',
    },
  },
  {
    id: "python->go",
    slug: "python-to-go",
    params: {
      source: "Python",
      target: "Go",
      sourceFile: "`.py` module",
      targetFile: "`.go` file",
      targetBuild: "go build ./... && go vet ./...",
      targetTest: "go test ./...",
      numericHazards:
        "Python `int` has no size limit and `//` floors toward negative infinity. Go `int64` overflows and `/` truncates toward zero.",
      clockHazards:
        "`datetime.now()` and `time.time()` read the wall clock. `locale` and `strftime` read the host locale.",
      sourceErrors: "a raised exception, such as `ValueError`",
      targetErrors: "a returned `error` value",
      stubMarkers: '`panic("not implemented")`, `// TODO` bodies and functions that return only zero values',
    },
  },
  {
    id: "javascript->typescript",
    slug: "javascript-to-typescript",
    params: {
      source: "JavaScript",
      target: "TypeScript",
      sourceFile: "`.js` file",
      targetFile: "`.ts` file",
      targetBuild: "npx tsc --noEmit",
      targetTest: "npx vitest run",
      numericHazards:
        "Both sides use 64-bit floats. A type annotation that adds `Math.trunc`, `parseInt` or `|0` changes the answer.",
      clockHazards:
        "`new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.",
      sourceErrors: "a thrown `Error` or a thrown non-`Error` value",
      targetErrors: "a thrown `Error` of the same class and message",
      stubMarkers: '`throw new Error("not implemented")` and `// TODO` bodies',
    },
  },
  {
    id: "python->typescript",
    slug: "python-to-typescript",
    params: {
      source: "Python",
      target: "TypeScript",
      sourceFile: "`.py` module",
      targetFile: "`.ts` file",
      targetBuild: "npx tsc --noEmit",
      targetTest: "npx vitest run",
      numericHazards:
        "Python `int` has no size limit, `//` floors and `round()` rounds half to even. TypeScript `number` loses integers above 2^53.",
      clockHazards:
        "`datetime.now()` and `time.time()` read the wall clock. `locale` and `strftime` read the host locale.",
      sourceErrors: "a raised exception, such as `ValueError`",
      targetErrors: "a thrown `Error` subclass",
      stubMarkers: '`throw new Error("not implemented")` and `// TODO` bodies',
    },
  },
].map((p) => Object.freeze({ ...p, params: Object.freeze(p.params) })));
