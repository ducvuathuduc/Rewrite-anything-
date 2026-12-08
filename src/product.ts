/**
 * Product name, defined once (Requirement 23.3).
 *
 * Every surface that shows the product name (Toolkit_CLI, MCP_Server,
 * Catalog_Generator, Plugin_Packages, Homepage, Docs_Site) reads it from
 * this constant. Builders take a `Product` argument that defaults to
 * `PRODUCT`, so a test can pass a test value and check that the confirmed
 * name does not appear in the output.
 *
 * Confirmed by the Owner on 08/12/2026 (Requirement 23 status block).
 */
export interface Product {
  /** Name shown to people: titles, headings, `--help`. */
  readonly displayName: string;
  /** Command name: `package.json` `bin` key and the usage line. */
  readonly cliName: string;
}

export const PRODUCT: Product = Object.freeze({
  displayName: "Twinport",
  cliName: "twinport",
});
