import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import type { HtmlPaste } from "@/lib/markdown/html-to-markdown";

import { isPlainPasteContext, pasteInsertion } from "./paste-html";

function stateOf(doc: string) {
  const state = EditorState.create({ doc, extensions: [markdown()] });
  ensureSyntaxTree(state, doc.length, 5000);
  return state;
}

/** `|` marks the position. */
function plainAt(docWithCaret: string) {
  const pos = docWithCaret.indexOf("|");
  return isPlainPasteContext(stateOf(docWithCaret.replace("|", "")), pos);
}

describe("isPlainPasteContext", () => {
  it("is true in fenced code, inline code, math and frontmatter", () => {
    expect(plainAt("Text\n\n```js\nconst a = |1;\n```\n")).toBe(true);
    expect(plainAt("Run `npm |test` now")).toBe(true);
    expect(plainAt("Euler: $e^{i|\\pi}$ ok")).toBe(true);
    expect(plainAt("$$\nx = |1\n$$\n")).toBe(true);
    expect(plainAt("$$ x = |1 $$\n")).toBe(true);
    expect(plainAt("---\ntags: [a|]\n---\n\nBody")).toBe(true);
    // Two dollars on a line pair up, as Vault renders them.
    expect(plainAt("Costs $5, |not $6")).toBe(true);
  });

  it("is false in ordinary text", () => {
    expect(plainAt("Text |here\n\n```js\ncode\n```\n")).toBe(false);
    expect(plainAt("Costs $5 |only")).toBe(false);
    expect(plainAt("$$\nx\n$$\n\nAfter |math")).toBe(false);
    expect(plainAt("---\ntags: [a]\n---\n\nBody |text")).toBe(false);
    expect(plainAt("Escaped \\$ and |\\$ dollars")).toBe(false);
  });
});

const block: HtmlPaste = { markdown: "# Title\n\n- a", block: true, hasText: true };
const inline: HtmlPaste = { markdown: "**bold**", block: false, hasText: true };

function insertAt(docWithCaret: string, paste: HtmlPaste) {
  const pos = docWithCaret.indexOf("|");
  const doc = docWithCaret.replace("|", "");
  const state = stateOf(doc);
  const { from, to, insert, cursor } = pasteInsertion(state, pos, pos, paste);
  const result = doc.slice(0, from) + insert + doc.slice(to);
  return result.slice(0, cursor) + "|" + result.slice(cursor);
}

describe("pasteInsertion", () => {
  it("inserts inline Markdown where the caret is", () => {
    expect(insertAt("foo |bar", inline)).toBe("foo **bold**|bar");
  });

  it("sets blocks apart with blank lines", () => {
    expect(insertAt("foo|", block)).toBe("foo\n\n# Title\n\n- a|");
    expect(insertAt("foo|bar", block)).toBe("foo\n\n# Title\n\n- a|\n\nbar");
    expect(insertAt("para\n|\nnext", block)).toBe("para\n\n# Title\n\n- a|\n\nnext");
    expect(insertAt("para\n\n|\n\nnext", block)).toBe("para\n\n# Title\n\n- a|\n\nnext");
  });

  it("replaces an empty list item or quote line it lands on", () => {
    expect(insertAt("Intro\n\n- |", block)).toBe("Intro\n\n# Title\n\n- a|");
    expect(insertAt("- [ ] |", block)).toBe("# Title\n\n- a|");
    expect(insertAt("> |", block)).toBe("# Title\n\n- a|");
  });
});
