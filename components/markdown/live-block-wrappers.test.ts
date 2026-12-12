import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { liveBlockWrapperRanges } from "@/components/markdown/live-block-wrappers";

/** Each wrapper as "class: first line..last line" (1-based). */
function wrappers(doc: string, skipped: number[] = []) {
  const state = EditorState.create({ doc, extensions: [markdown()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const out: string[] = [];
  const set = liveBlockWrapperRanges(state, new Set(skipped));
  set.between(0, state.doc.length + 1, (from, to, value) => {
    const spec = (value as unknown as { tagName: string; attributes: { class: string } }).attributes ?? {
      class: "",
    };
    const className = String(spec.class).replace("vault-live-block ", "");
    const first = state.doc.lineAt(from).number;
    const last = state.doc.lineAt(to).number;
    out.push(`${className}: ${first}..${last}`);
  });
  // Wrappers starting together come in rank order; compare as a set.
  return out.sort();
}

describe("Live block wrappers", () => {
  it("wraps paragraphs and headings like Read, each over its own lines", () => {
    expect(wrappers("# Title\n\nOne line\nand its second line.\n\n## Part\n\nLast.")).toEqual([
      "vault-md-h1: 1..1",
      "vault-md-h2: 6..6",
      "vault-md-p: 3..4",
      "vault-md-p: 8..8",
    ]);
  });

  it("nests a quote's paragraphs inside it", () => {
    expect(wrappers("> Quoted\n> still quoted\n\nAfter.")).toEqual([
      "vault-md-blockquote: 1..2",
      "vault-md-p: 1..2",
      "vault-md-p: 4..4",
    ]);
  });

  it("leaves callouts, lists and code to their own Live drawing", () => {
    expect(wrappers("> [!note] Title\n> Body\n\n- a\n- b\n\n```js\nx\n```\n\nText.")).toEqual(["vault-md-p: 11..11"]);
  });

  it("skips a block that touches a line something else draws", () => {
    expect(wrappers("First.\n\n![img](a.png)\n\nLast.", [3])).toEqual(["vault-md-p: 1..1", "vault-md-p: 5..5"]);
  });

  it("covers the document's last line", () => {
    expect(wrappers("Only line")).toEqual(["vault-md-p: 1..1"]);
  });
});
