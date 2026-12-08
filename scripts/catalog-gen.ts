/**
 * catalog-gen: renders the three Plugin_Packages and the Docs_Site Skills and
 * agents page from the Catalog (task 17.2; Requirements 14, 15, 16, 17.6).
 *
 * Usage: node dist-scripts/scripts/catalog-gen.js [--root <dir>]
 *
 * Builds the whole tree in memory first, then writes it. Exit 0 on success,
 * 1 on a CatalogRenderError (nothing written), 2 on a usage error.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalogTree, DOCS_PAGE, PLUGIN_DIRS, writeCatalogTree, type CatalogBuild } from "../src/catalog/build.js";
import { CatalogRenderError } from "../src/catalog/generator.js";

const USAGE = "Usage: catalog-gen [--root <dir>]";

class UsageError extends Error {}

export interface CatalogGenIo {
  out(text: string): void;
  err(text: string): void;
}

function parseRoot(argv: readonly string[]): string {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--root") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`missing value for ${flag}`);
      root = value;
      i++;
    } else {
      throw new UsageError(`unknown argument: ${flag}`);
    }
  }
  return resolve(root);
}

/** Runs the build and the write, prints one line per output, returns the exit code. */
export function runCatalogGen(argv: readonly string[], io: CatalogGenIo): number {
  let root: string;
  try {
    root = parseRoot(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(`catalog-gen: ${err.message}\n${USAGE}\n`);
      return 2;
    }
    throw err;
  }
  let build: CatalogBuild;
  try {
    build = buildCatalogTree({ root });
  } catch (err) {
    if (err instanceof CatalogRenderError) {
      io.err(`catalog-gen: ${err.message}\n`);
      return 1;
    }
    throw err;
  }
  const result = writeCatalogTree(root, build);
  for (const dir of Object.values(PLUGIN_DIRS)) io.out(`${dir}: ${build.perDir[dir]} files\n`);
  io.out(`${DOCS_PAGE}\n`);
  io.out(`${result.written.length} written, ${result.removed.length} removed, ${result.unchanged} unchanged\n`);
  io.out(`${build.countsLine}\n`);
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  process.exitCode = runCatalogGen(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
