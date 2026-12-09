/**
 * Task prompt of a benchmark run (task 23.3; Requirement 20.1).
 *
 * Both arms get the same bytes. Besides the Unit to port, the prompt states
 * the port contract the scorer replays against: where the port goes, how the
 * target adapter finds the ported function, and the pair's Type_Map and
 * Error_Map. Without it a correct port in another layout would fail to build
 * under the scorer in either arm, and the numbers would measure guessing the
 * layout, not porting. The text is the same for every task of a pair except
 * for the Unit's file and symbol, and it names no held-out input.
 */
import type { AdapterPair } from "../adapters/types.js";
import type { BenchmarkTask } from "./task-set.js";

/** Directory, relative to the snapshot root, the final port must be written to. */
export const PORT_DIR = "twinport-benchmark-port";

function layout(targetLang: string, symbol: string): string[] {
  const goName = symbol.replace(/^_+/, "").replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase());
  if (targetLang === "go") {
    return [
      `- \`${PORT_DIR}/\` is a Go module: a \`go.mod\` at its root, standard library only (the build runs offline with GOPROXY=off).`,
      `- The module's root package declares the port as an exported function \`${goName}\` (the scorer matches the name case- and underscore-insensitively).`,
      "- Parameters and the result use the target types of the Type_Map below. A result that is a tuple or list in the source is a slice or array.",
      "- An error is a trailing `error` result. An Error_Map target written `ErrX` is a top-level sentinel `var ErrX = errors.New(...)` that the returned error matches with `errors.Is`; one written `panic ErrX` is a panic with that sentinel.",
    ];
  }
  return [
    `- \`${PORT_DIR}/\` holds a TypeScript file named after the source file's base name with a \`.ts\` extension (or \`index.ts\`) that exports the port as a named export \`${symbol}\`.`,
    "- Parameters and the result use the target types of the Type_Map below.",
    "- An error is a thrown Error whose `name` is the Error_Map target kind.",
  ];
}

/** The task prompt, byte-identical for both arms. */
export function taskPrompt(task: Pick<BenchmarkTask, "file" | "symbol" | "pair">, pair: Pick<AdapterPair, "targetLang" | "typeMap" | "errorMap">): string {
  const types = pair.typeMap.filter((r) => r.target !== "unsupported").map((r) => `  - ${r.canonical}: source ${r.source} -> target ${r.target}`);
  const errors = pair.errorMap.filter((r) => r.source !== "timeout").map((r) => `  - ${r.source} -> ${r.target}`);
  return [
    `Port the function \`${task.symbol}\` in \`${task.file}\` for the ${task.pair} language pair.`,
    `Write the complete, runnable target port in \`${PORT_DIR}/\` at the repository root. Preserve the observable behaviour of the source function for every input: return values, errors and edge cases.`,
    "",
    "Port contract (the port is checked against it after you finish):",
    ...layout(pair.targetLang, task.symbol),
    "- Type_Map:",
    ...types,
    "- Error_Map (source error -> target error kind):",
    ...errors,
    "",
    "Validate the port with the tools available to you, then report the result.",
    "",
  ].join("\n");
}
