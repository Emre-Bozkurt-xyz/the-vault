import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { isKnownSnippetVariable, themeTokenVariables } from "@/lib/snippets/variables";

describe("snippet variables", () => {
  it("lists exactly the custom properties tokens.css defines", () => {
    const tokens = readFileSync(fileURLToPath(new URL("../../app/styles/tokens.css", import.meta.url)), "utf8");
    const defined = new Set(Array.from(tokens.matchAll(/^\s*(--[a-z0-9-]+):/gm), (match) => match[1]));
    expect([...themeTokenVariables].sort()).toEqual([...defined].sort());
  });

  it("knows the callout and document variables, not typos", () => {
    expect(isKnownSnippetVariable("--foreground")).toBe(true);
    expect(isKnownSnippetVariable("--callout-color")).toBe(true);
    expect(isKnownSnippetVariable("--vault-doc-line-height")).toBe(true);
    expect(isKnownSnippetVariable("--forground")).toBe(false);
    expect(isKnownSnippetVariable("--snip-accent")).toBe(false);
  });
});
