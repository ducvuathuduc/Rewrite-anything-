// Behaviour Graph schema (Relate / openCypher). Shown by `twinport graph stats --schema`.
//
//   (:Module)-[:DECLARES]->(:Function)
//   (:Function)-[:CALLS]->(:Function)
//   (:Case)-[:COVERS]->(:Function)                      recorded input + what the source did
//   (:Run)-[:CHECKED]->(:Port)-[:PORTS]->(:Function)    one Parity_Gate run of one port
//   (:Divergence)-[:ON_CASE]->(:Case)
//   (:Divergence)-[:IN_RUN]->(:Run)
//   (:Lesson)-[:EXPLAINS]->(:Divergence)                derived: same pair + value class + kind
//   (:Lesson)-[:APPLIES_TO {role, distance}]->(:Function) root-cause dependency (shared-dependency | witness | candidate-dependency)
//   (:Fix)-[:RESOLVES]->(:Lesson)                       derived: failed port -> later parity port of the same function
//   (:Fix)-[:FROM_PORT]->(:Port), (:Fix)-[:TO_PORT]->(:Port)
//
// Properties carry pair ("typescript->go"), zone and locale (Case, Divergence)
// and value class. Lesson and Divergence carry a 64-d keyless hashed
// embedding with a vector index (see embed.ts).

import { EMBED_DIM } from "./embed.js";

export const SCHEMA_VERSION = "twinport.behaviour-graph/v1";

export const LABELS = ["Module", "Function", "Case", "Run", "Port", "Divergence", "Lesson", "Fix"] as const;

export const SCHEMA_STATEMENTS: readonly string[] = [
  ...LABELS.map((l) => `CREATE CONSTRAINT ${l.toLowerCase()}_id IF NOT EXISTS FOR (n:${l}) REQUIRE n.id IS UNIQUE`),
  `CREATE VECTOR INDEX lesson_emb IF NOT EXISTS FOR (l:Lesson) ON (l.embedding) OPTIONS {indexConfig: {\`vector.dimensions\`: ${EMBED_DIM}, \`vector.similarity_function\`: 'cosine'}}`,
  `CREATE VECTOR INDEX divergence_emb IF NOT EXISTS FOR (d:Divergence) ON (d.embedding) OPTIONS {indexConfig: {\`vector.dimensions\`: ${EMBED_DIM}, \`vector.similarity_function\`: 'cosine'}}`,
  "CREATE FULLTEXT INDEX lesson_text IF NOT EXISTS FOR (l:Lesson) ON EACH [l.text]",
];

export const SCHEMA_TEXT = `(:Module)-[:DECLARES]->(:Function)
(:Function)-[:CALLS]->(:Function)
(:Case)-[:COVERS]->(:Function)
(:Run)-[:CHECKED]->(:Port)-[:PORTS]->(:Function)
(:Divergence)-[:ON_CASE]->(:Case)
(:Divergence)-[:IN_RUN]->(:Run)
(:Lesson)-[:EXPLAINS]->(:Divergence)
(:Lesson)-[:APPLIES_TO {role, distance}]->(:Function)
(:Fix)-[:RESOLVES]->(:Lesson)
(:Fix)-[:FROM_PORT|TO_PORT]->(:Port)`;
