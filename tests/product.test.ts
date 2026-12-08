import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRODUCT, type Product } from "../src/product.js";
import { EXIT_USAGE, helpText, run, usageLine, versionText } from "../src/toolkit-cli.js";

// Task 1.2: product-name constant, `twinport` bin entry, --help/--version
// (Requirements 18.5, 23.3, 23.8).

const TEST_PRODUCT: Product = { displayName: "Zeta Test Name", cliName: "zeta-test" };

function capture(argv: string[], product?: Product, version = () => "9.9.9") {
  let out = "";
  let err = "";
  const code = run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, product, version);
  return { code, out, err };
}

describe("PRODUCT", () => {
  it("holds the confirmed display name and CLI name", () => {
    expect(PRODUCT).toEqual({ displayName: "Twinport", cliName: "twinport" });
    expect(Object.isFrozen(PRODUCT)).toBe(true);
  });

  it("CLI name has 3 to 20 lowercase letters, digits or hyphens (Req 23.2)", () => {
    expect(PRODUCT.cliName).toMatch(/^[a-z0-9-]{3,20}$/);
  });
});

describe("package.json bin", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    bin: Record<string, string>;
    version: string;
  };

  it("maps the CLI name to the Toolkit_CLI and keeps migration-agent (Req 18.5, 23.8)", () => {
    expect(pkg.bin[PRODUCT.cliName]).toBe("dist/toolkit-cli.js");
    expect(pkg.bin["migration-agent"]).toBe("dist/cli.js");
  });

  it("--version prints the package.json version", () => {
    const r = run(["--version"], { out: (t) => expect(t).toBe(`twinport ${pkg.version}\n`), err: () => {} });
    expect(r).toBe(0);
  });
});

describe("toolkit-cli", () => {
  it.each(["--help", "-h"])("%s prints help on stdout and exits 0", (flag) => {
    const r = capture([flag]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toContain("Twinport");
    expect(r.out).toContain("Usage: twinport");
    expect(r.out).toContain("--version");
  });

  it.each(["--version", "-V"])("%s prints name and version and exits 0", (flag) => {
    expect(capture([flag])).toEqual({ code: 0, out: "twinport 9.9.9\n", err: "" });
  });

  it.each([
    [[], "missing command"],
    [["--bogus"], "unknown flag: --bogus"],
    [["frobnicate"], "unknown command: frobnicate"],
  ])("argv %j exits 2 with the reason and usage on stderr", (argv, reason) => {
    const r = capture(argv);
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.out).toBe("");
    expect(r.err).toBe(`twinport: ${reason}\n${usageLine()}\n`);
  });

  it("uses only the constant: a test value leaves zero occurrences of the confirmed name (Req 23.3)", () => {
    const texts = [
      helpText(TEST_PRODUCT),
      versionText("1.0.0", TEST_PRODUCT),
      capture(["--help"], TEST_PRODUCT).out,
      capture(["nope"], TEST_PRODUCT).err,
    ];
    for (const text of texts) {
      expect(text).toContain(TEST_PRODUCT.cliName);
      expect(text.toLowerCase()).not.toContain("twinport");
    }
    expect(texts[0]).toContain(TEST_PRODUCT.displayName);
  });
});
