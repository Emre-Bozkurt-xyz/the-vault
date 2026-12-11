import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { compileSnippet } from "@/lib/snippets/compile";
import { applySnippetScope, snippetScopeAttribute } from "@/lib/snippets/scope";

/**
 * The guide's "Examples gallery" promises copy-paste snippets that save with
 * no dropped rule. Each example is compiled here by the real compiler, so a
 * compiler change that would break one (or a guide edit that slips in an
 * unsupported property) fails the suite instead of a reader.
 */
const guidePath = fileURLToPath(
  new URL("../../content/docs/customization/css-snippets.md", import.meta.url),
);

function galleryExamples() {
  const guide = readFileSync(guidePath, "utf8").replace(/\r\n/g, "\n");
  const start = guide.indexOf("\n## Examples gallery\n");
  expect(start).toBeGreaterThan(-1);
  const end = guide.indexOf("\n## ", start + 1);
  const section = guide.slice(start, end === -1 ? undefined : end);
  return Array.from(section.matchAll(/\*\*([^*\n]+)\*\*\s*\n+```css\n([\s\S]*?)```/g), (match) => ({
    title: match[1].trim(),
    css: match[2],
  }));
}

const DOC = "33333333-3333-3333-3333-333333333333";

describe("css-snippets guide: examples gallery", () => {
  const examples = galleryExamples();

  it("has a handful of examples", () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
  });

  it.each(examples)("$title compiles cleanly with nothing dropped", ({ css }) => {
    const result = compileSnippet(css);
    // Notes (`info`) are allowed: a Read-only drop cap is still a fine example.
    expect(result.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.css.length).toBeGreaterThan(0);

    const served = applySnippetScope(result.css, DOC) as string;
    expect(served).toContain(`[${snippetScopeAttribute}="${DOC}"]`);
    expect(served).not.toMatch(/url\(|position:\s*(fixed|sticky)|</);
  });
});
