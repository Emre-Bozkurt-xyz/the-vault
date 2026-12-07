import { describe, expect, it } from "vitest";

import { MAX_SKELETON_ROWS, templateSkeleton, type TemplateSkeleton } from "./template-skeleton";

function rowsOf(markdown: string) {
  const skeleton = templateSkeleton(markdown);
  if (skeleton.kind !== "rows") throw new Error(`expected rows, got ${skeleton.kind}`);
  return skeleton.rows;
}

describe("templateSkeleton", () => {
  it("is blank for empty or whitespace-only input", () => {
    expect(templateSkeleton("")).toEqual({ kind: "blank" });
    expect(templateSkeleton("\n  \n\n")).toEqual({ kind: "blank" });
    expect(templateSkeleton("---\ntags: [a]\n---\n")).toEqual({ kind: "blank" });
  });

  it("classifies each row kind", () => {
    const headings = rowsOf("# Title\n## Sub\n#### Deep\n- [x] done");
    expect(headings.map((row) => row.type)).toEqual(["heading", "heading", "heading", "checkbox"]);
    expect(headings.map((row) => (row.type === "heading" ? row.level : 0))).toEqual([1, 2, 3, 0]);
    const kinds = rowsOf("- [ ] a\n- b\n1. c\n> q\nplain").map((row) => row.type);
    expect(kinds).toEqual(["checkbox", "bullet", "bullet", "quote", "text"]);
  });

  it("does not take a hashtag or a bare dash for a heading or list", () => {
    expect(rowsOf("#tag\n-dash").map((row) => row.type)).toEqual(["text", "text"]);
  });

  it("skips a leading frontmatter block", () => {
    const rows = rowsOf("---\ntags: [a]\nsummary: Secret words\n---\n- [ ] one\n");
    expect(rows).toEqual([{ type: "checkbox", width: 1 }]);
  });

  it("keeps a --- that is not frontmatter", () => {
    // Not leading.
    expect(rowsOf("Intro\n---\nbody\n---\n").map((row) => row.type)).toEqual(["text", "text", "text", "text"]);
    // Leading but never closed.
    expect(rowsOf("---\n- [ ] one\n").map((row) => row.type)).toEqual(["text", "checkbox"]);
  });

  it("detects a board and clamps its columns to 2-4", () => {
    const board = (headings: number) =>
      `---\nview: board\n---\n${Array.from({ length: headings }, (_, i) => `## Col ${i}\n- [ ] card\n`).join("")}`;
    expect(templateSkeleton(board(3))).toEqual({ kind: "columns", count: 3 });
    expect(templateSkeleton(board(1))).toEqual({ kind: "columns", count: 2 });
    expect(templateSkeleton(board(9))).toEqual({ kind: "columns", count: 4 });
    expect(templateSkeleton(board(0))).toEqual({ kind: "columns", count: 3 });
    expect(templateSkeleton('---\nview: "board"\n---\n## A\n## B\n')).toEqual({ kind: "columns", count: 2 });
  });

  it("does not treat view: board outside frontmatter as a board", () => {
    expect(templateSkeleton("view: board\n## A\n## B\n").kind).toBe("rows");
  });

  it("buckets widths by line length, ignoring the marker", () => {
    const rows = rowsOf(["short", "a".repeat(20), "b".repeat(45), "c".repeat(120), "- " + "d".repeat(20)].join("\n"));
    expect(rows.map((row) => row.width)).toEqual([1, 2, 3, 4, 2]);
  });

  it("caps the rows and ignores blank lines", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n\n");
    expect(rowsOf(lines)).toHaveLength(MAX_SKELETON_ROWS);
  });

  it("treats fenced code as text rows and drops the fence lines", () => {
    const rows = rowsOf("```ts\n# not a heading\n- not a bullet\n```\n- real");
    expect(rows.map((row) => row.type)).toEqual(["text", "text", "bullet"]);
  });

  it("counts macros as ordinary text, and an empty item as a short row", () => {
    expect(rowsOf("{{cursor}}\n- [ ]\n-\n# {{title}}\n{{date}}")).toEqual([
      { type: "text", width: 1 },
      { type: "checkbox", width: 1 },
      { type: "bullet", width: 1 },
      { type: "heading", level: 1, width: 1 },
      { type: "text", width: 1 },
    ]);
  });

  it("handles CRLF and a BOM", () => {
    expect(rowsOf("﻿---\r\ntags: [a]\r\n---\r\n- [ ] one\r\n")).toEqual([{ type: "checkbox", width: 1 }]);
  });

  it("never puts any of the document's text in its output", () => {
    const secret = "SecretPlans";
    const markdown = `---\nsummary: ${secret}\n---\n# ${secret} heading\n- [ ] ${secret} task\n> ${secret}\n${secret}\n`;
    const skeleton: TemplateSkeleton = templateSkeleton(markdown);
    expect(JSON.stringify(skeleton)).not.toContain(secret);
    const board = templateSkeleton(`---\nview: board\n---\n## ${secret}\n`);
    expect(JSON.stringify(board)).not.toContain(secret);
  });
});
