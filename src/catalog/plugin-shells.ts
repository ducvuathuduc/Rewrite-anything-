// Plugin_Package shells (task 17.2; Requirements 14.1, 14.7, 15.1, 15.2,
// 16.1). Each shell is a plain file under `templates/plugins/<agent>/`,
// rendered with the same `renderTemplate` as the Catalog. The output path is
// the template path relative to that directory, with one exception: the Cursor
// rule template `rules/parity.mdc` renders to `rules/<plugin>-parity.mdc`.

import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT, type Product } from "../product.js";
import { type AgentTarget, CatalogRenderError, renderTemplate } from "./generator.js";

/** Shell templates live under `<templatesDir>/plugins/<agent>/`. */
export const PLUGIN_TEMPLATES_SUBDIR = "plugins";

/** The one template whose output name carries the plugin name. */
const CURSOR_RULE_TEMPLATE = "rules/parity.mdc";

export interface RenderedShell {
  /** Output path relative to `plugins/<agent>/`, `/`-separated. */
  path: string;
  content: string;
  /** Template label, `templates/plugins/<agent>/<path>`. */
  template: string;
}

/** The parameter values every shell template may place. */
export function shellParams(product: Product, version: string): Record<string, string> {
  return {
    plugin: product.cliName,
    product: product.displayName,
    version,
    mcpCommand: `${product.cliName}-mcp`,
    mcpServer: product.cliName,
  };
}

function outputPath(agent: AgentTarget, rel: string, product: Product): string {
  if (agent === "cursor" && rel === CURSOR_RULE_TEMPLATE) return `rules/${product.cliName}-parity.mdc`;
  return rel;
}

function readDir(absDir: string, template: string): Dirent[] {
  try {
    return readdirSync(absDir, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "read error";
    throw new CatalogRenderError(template, "template", `cannot read the template directory (${code})`);
  }
}

function listTemplateFiles(absDir: string, rel: string, template: string): string[] {
  const out: string[] = [];
  for (const entry of readDir(absDir, template)) {
    const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listTemplateFiles(join(absDir, entry.name), childRel, template));
    else out.push(childRel);
  }
  return out;
}

/**
 * Renders every shell file of one agent in memory. Paths are walked including
 * dot files and dot directories and sorted by code-unit order. A `.json`
 * output that does not parse throws `CatalogRenderError`.
 */
export function renderShells(
  agent: AgentTarget,
  opts: { templatesDir: string; product?: Product; version: string },
): RenderedShell[] {
  const product = opts.product ?? PRODUCT;
  const params = shellParams(product, opts.version);
  const dir = join(opts.templatesDir, PLUGIN_TEMPLATES_SUBDIR, agent);
  const dirLabel = `templates/${PLUGIN_TEMPLATES_SUBDIR}/${agent}`;
  const files = listTemplateFiles(dir, "", dirLabel);
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return files.map((rel) => {
    const template = `${dirLabel}/${rel}`;
    let text: string;
    try {
      text = readFileSync(join(dir, ...rel.split("/")), "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "read error";
      throw new CatalogRenderError(template, "template", `cannot read the template (${code})`);
    }
    const content = renderTemplate(text, params, template).replace(/\n*$/, "\n");
    if (rel.toLowerCase().endsWith(".json")) {
      try {
        JSON.parse(content);
      } catch (err) {
        throw new CatalogRenderError(template, "json", `does not parse as JSON (${(err as Error).message})`);
      }
    }
    return { path: outputPath(agent, rel, product), content, template };
  });
}
