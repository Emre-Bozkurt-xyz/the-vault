import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { liveBlockWrapperRanges } from "@/components/markdown/live-block-wrappers";

type Group = { startLine: number; endLine: number };

/**
 * Each wrapper as "class: first..last" (1-based), outer ones first; a plain
 * wrapper (no contract class) is "block". Attributes other than the class
 * follow in brackets.
 */
function wrappers(doc: string, groups: Group[] = [], hidden: number[] = [], firstVisibleLine?: number) {
  const state = EditorState.create({ doc, extensions: [markdown()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const lines = new Set(hidden);
  for (const { startLine, endLine } of groups) for (let line = startLine; line <= endLine; line += 1) lines.add(line);

  const found: { text: string; first: number; rank: number }[] = [];
  liveBlockWrapperRanges(state, { lines, groups, firstVisibleLine }).between(0, state.doc.length + 1, (from, to, value) => {
    const { attributes, rank } = value as unknown as { attributes: Record<string, string>; rank: number };
    const { class: className, ...rest } = attributes;
    const name = className.replace(/^vault-live-block ?/, "").replace("vault-md-", "") || "block";
    const extra = Object.entries(rest).map(([key, text]) => (text ? `${key}=${text}` : key));
    const first = state.doc.lineAt(from).number;
    found.push({
      text: `${name}: ${first}..${state.doc.lineAt(to).number}${extra.length ? ` [${extra.join(", ")}]` : ""}`,
      first,
      rank,
    });
  });
  return found.sort((a, b) => a.first - b.first || b.rank - a.rank).map(({ text }) => text);
}

describe("Live block wrappers", () => {
  it("wraps paragraphs and headings like Read, each over its own lines", () => {
    expect(wrappers("# Title\n\nOne line\nand its second line.\n\n## Part\n\nLast.")).toEqual([
      "h1: 1..1",
      "p: 3..4",
      "h2: 6..6",
      "p: 8..8",
    ]);
  });

  it("nests a quote's paragraphs inside it", () => {
    expect(wrappers("> Quoted\n> still quoted\n\nAfter.")).toEqual(["blockquote: 1..2", "p: 1..2", "p: 4..4"]);
  });

  it("keeps a block drawn inside a quote in the quote", () => {
    const doc = "> Look:\n> ```svg\n> <svg></svg>\n> ```\n> After.\n\nOut.";
    expect(wrappers(doc, [{ startLine: 2, endLine: 4 }])).toEqual(["blockquote: 1..5", "p: 1..1", "p: 5..5", "p: 7..7"]);
  });

  it("gives every other top-level block a plain wrapper", () => {
    expect(wrappers("```js\nx\n```\n\n***\n\nText.")).toEqual(["block: 1..3", "vault-live-hr: 5..5", "p: 7..7"]);
  });

  it("nests lists and items, whatever the source indentation", () => {
    const nested = ["ul: 1..4", "li: 1..3", "ul: 2..3", "li: 2..2", "li: 3..3", "li: 4..4"];
    expect(wrappers("- a\n  - b\n  - c\n- d")).toEqual(nested);
    expect(wrappers("- a\n    - b\n    - c\n- d")).toEqual(nested);
  });

  it("puts paragraphs in the items of loose lists only, as Read does", () => {
    expect(wrappers("- a\n\n- b")).toEqual(["ul: 1..3", "li: 1..1", "p: 1..1", "li: 3..3", "p: 3..3"]);
    expect(wrappers("- a\n\n  more\n- b")).toEqual([
      "ul: 1..4",
      "li: 1..3",
      "p: 1..1",
      "p: 3..3",
      "li: 4..4",
      "p: 4..4",
    ]);
  });

  it("numbers items from the list's first number", () => {
    expect(wrappers("3. a\n3. b")).toEqual([
      "ol: 1..2",
      "li: 1..1 [style=counter-set: list-item 3]",
      "li: 2..2 [style=counter-set: list-item 4]",
    ]);
  });

  it("marks tasks and their status", () => {
    expect(wrappers("- [ ] a\n- [-] b\n- c")).toEqual([
      "ul: 1..3",
      "li: 1..1 [data-live-task]",
      "li: 2..2 [data-live-task, data-task-status=cancelled]",
      "li: 3..3",
    ]);
  });

  it("wraps a block something else draws as one block", () => {
    const image = [{ startLine: 3, endLine: 3 }];
    expect(wrappers("First.\n\n![img](a.png)\n\nLast.", image)).toEqual(["p: 1..1", "block: 3..3", "p: 5..5"]);
    // Text right against it keeps its own paragraph on either side.
    expect(wrappers("First.\nmore\n![img](a.png)\nLast.", image)).toEqual(["p: 1..2", "block: 3..3", "p: 4..4"]);
  });

  it("keeps an image indented under an item in that item", () => {
    expect(wrappers("- a\n\n  ![img](a.png)\n- b", [{ startLine: 3, endLine: 3 }])).toEqual([
      "ul: 1..4",
      "li: 1..3",
      "p: 1..1",
      "li: 4..4",
      "p: 4..4",
    ]);
  });

  it("leaves a container right under a list out of it", () => {
    expect(wrappers("- a\n:::box\n:::", [{ startLine: 2, endLine: 3 }])).toEqual(["ul: 1..1", "li: 1..1", "block: 2..3"]);
  });

  it("leaves hidden frontmatter alone", () => {
    expect(wrappers("---\ntags:\n  - a\n---\nText.", [], [1, 2, 3, 4])).toEqual(["p: 5..5"]);
  });

  it("marks the top block when hidden lines come before it", () => {
    const hidden = [1, 2, 3, 4];
    const front = "---\na: 1\n---\n\n";
    expect(wrappers(`${front}Text.\n\nMore.`, [], hidden, 5)).toEqual(["p: 5..5 [data-first-block]", "p: 7..7"]);
    expect(wrappers(`${front}- a`, [], hidden, 5)).toEqual(["ul: 5..5 [data-first-block]", "li: 5..5"]);
    const image = [{ startLine: 5, endLine: 5 }];
    expect(wrappers(`${front}![img](a.png)`, image, hidden, 5)).toEqual(["block: 5..5 [data-first-block]"]);
    // A blank line on show comes first: the block keeps its space below it.
    expect(wrappers(`${front}\nText.`, [], hidden, 5)).toEqual(["p: 6..6"]);
  });

  it("covers the document's last line", () => {
    expect(wrappers("Only line")).toEqual(["p: 1..1"]);
  });
});
