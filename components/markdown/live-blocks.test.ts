import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { codeFenceLineNumbers } from "@/components/markdown/code-fences";
import {
  getLiveBlockLineNumbers,
  getMarkdownLiveBlocks,
  liveBlockEditField,
  liveBlocksMovedFrom,
  liveRevealField,
  type LiveBlock,
} from "@/components/markdown/live-blocks";
import { scanExtensionContainers } from "@/lib/extension-host/blocks";

/**
 * The Live block scan is cached per document revision and syntax tree, and
 * an edit that cannot change any block moves the previous blocks instead of
 * rescanning (performance plan, slice 4). These pin what it finds, and that a
 * cached or moved result never outlives the document or tree it was computed
 * for: after every edit the blocks equal a scan of a brand-new state with the
 * same text.
 */

/**
 * The parser works to a time budget, so under load a state can hold a partial
 * tree. Finish the parse and take it into the state (an empty transaction
 * does), so every comparison sees the whole document parsed.
 */
function parsed(state: EditorState) {
  if (syntaxTreeAvailable(state)) {
    return state;
  }

  ensureSyntaxTree(state, state.doc.length, 5000);
  return state.update({}).state;
}

const editorExtensions = [markdown(), liveBlockEditField, liveRevealField];

function editor(doc: string, cursor = 0) {
  return parsed(
    EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: editorExtensions,
    }),
  );
}

function apply(state: EditorState, spec: TransactionSpec) {
  return parsed(state.update(spec).state);
}

/** Kind and line span of each block, the shape the assertions compare. */
function shape(blocks: readonly LiveBlock[]) {
  return blocks.map((block) => `${block.kind} ${block.startLine}-${block.endLine}`);
}

/** The scan of a state that has never been scanned, to compare a cached one with. */
function fresh(state: EditorState) {
  return getMarkdownLiveBlocks(editor(state.doc.toString()));
}

function expectFresh(state: EditorState) {
  expect(getMarkdownLiveBlocks(state)).toEqual(fresh(state));
}

const RICH = [
  "# Title", // 1
  "", // 2
  "| Name | Value |", // 3
  "| ---- | ----- |", // 4
  "| a    | 1     |", // 5
  "", // 6
  "$$", // 7
  "x = 1", // 8
  "$$", // 9
  "", // 10
  "> [!note] Callout", // 11
  "> Body line.", // 12
  "", // 13
  "```", // 14
  "| not | a table |", // 15
  "| --- | ------- |", // 16
  "```", // 17
  "", // 18
  "$$ y = 2 $$", // 19
  "", // 20
  "Outro.", // 21
].join("\n");

describe("getMarkdownLiveBlocks", () => {
  it("finds tables, math, callouts and single-line math, never inside a fence", () => {
    expect(shape(getMarkdownLiveBlocks(editor(RICH)))).toEqual([
      "table 3-5",
      "mathBlock 7-9",
      "callout 11-12",
      "mathBlock 19-19",
    ]);
  });

  it("reuses the scan for a selection-only change, and rescans after an edit", () => {
    const state = editor(RICH);
    const blocks = getMarkdownLiveBlocks(state);
    const moved = apply(state, { selection: EditorSelection.cursor(20) });
    expect(getMarkdownLiveBlocks(moved)).toBe(blocks);
    expect(getLiveBlockLineNumbers(moved)).toBe(getLiveBlockLineNumbers(state));

    const edited = apply(moved, { changes: { from: 0, insert: "x" } });
    expect(getMarkdownLiveBlocks(edited)).not.toBe(blocks);
    expectFresh(edited);
    expect(getMarkdownLiveBlocks(edited)[0].from).toBe(blocks[0].from + 1);
  });

  it("reuses code fence lines for a selection-only change", () => {
    const state = editor(RICH);
    const moved = apply(state, { selection: EditorSelection.cursor(5) });
    expect(codeFenceLineNumbers(moved)).toBe(codeFenceLineNumbers(state));
    expect([...codeFenceLineNumbers(state).all]).toEqual([14, 15, 16, 17]);
    expect([...codeFenceLineNumbers(state).marks]).toEqual([14, 17]);
    const edited = apply(state, { changes: { from: 0, insert: "\n" } });
    expect([...codeFenceLineNumbers(edited).all]).toEqual([15, 16, 17, 18]);
  });

  it("draws svg fences and html marked render, whole fence at once", () => {
    const state = editor('Text.\n\n```svg\n<svg></svg>\n```\n\n~~~html render\n<b>a</b>\n\n<i>b</i>\n~~~\n');
    const blocks = getMarkdownLiveBlocks(state);
    expect(shape(blocks)).toEqual(["visual 3-5", "visual 7-11"]);
    expect(blocks[1]).toMatchObject({ fence: { owner: null, name: "html" }, body: "<b>a</b>\n\n<i>b</i>" });
    expect(state.doc.sliceString(blocks[0].from, blocks[0].to)).toBe("```svg\n<svg></svg>\n```");
  });

  it("draws fences inside list items and quotes, without their prefixes", () => {
    const list = editor("- item\n\n  ```svg\n  <svg>\n    <g/>\n  </svg>\n  ```\n- next\n");
    expect(shape(getMarkdownLiveBlocks(list))).toEqual(["visual 3-7"]);
    expect(getMarkdownLiveBlocks(list)[0]).toMatchObject({ body: "<svg>\n  <g/>\n</svg>" });

    const quote = editor("> Look:\n>\n> ```html render\n> <b>a</b>\n>\n> <i>b</i>\n> ```\n");
    expect(shape(getMarkdownLiveBlocks(quote))).toEqual(["visual 3-7"]);
    expect(getMarkdownLiveBlocks(quote)[0]).toMatchObject({ body: "<b>a</b>\n\n<i>b</i>" });

    const both = editor("> - item\n>   ```svg\n>   <svg></svg>\n>   ```\n");
    expect(shape(getMarkdownLiveBlocks(both))).toEqual(["visual 2-4"]);
  });

  it("leaves code samples, open, empty, marker-line, callout and nested fences as source", () => {
    for (const markdown of [
      "```html\n<b>a</b>\n```\n",
      "```svg\n<svg></svg>\n",
      "```svg\n\n```\n",
      "- ```svg\n  <svg></svg>\n  ```\n",
      "````md\n```svg\n<svg></svg>\n```\n````\n",
    ]) {
      expect(shape(getMarkdownLiveBlocks(editor(markdown)))).toEqual([]);
    }
  });

  describe("edits", () => {
    const lineEnd = (state: EditorState, line: number) => state.doc.line(line).to;

    it("a row typed after a table extends it, and deleting it shrinks it back", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: lineEnd(state, 5), insert: "\n| b    | 2     |" } });
      expect(shape(getMarkdownLiveBlocks(state))[0]).toBe("table 3-6");
      expectFresh(state);
      state = apply(state, { changes: { from: lineEnd(state, 5), to: lineEnd(state, 6) } });
      expect(shape(getMarkdownLiveBlocks(state))[0]).toBe("table 3-5");
      expectFresh(state);
    });

    it("typing inside a table cell keeps one table with the new source", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: state.doc.line(5).from + 3, insert: "zz" } });
      const [table] = getMarkdownLiveBlocks(state);
      expect(table.kind).toBe("table");
      expect(table.source).toContain("| azz");
      expectFresh(state);
    });

    it("breaking the delimiter row removes the table", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: state.doc.line(4).from + 2, insert: "x" } });
      expect(shape(getMarkdownLiveBlocks(state))).not.toContain("table 3-5");
      expectFresh(state);
    });

    it("a line typed at a callout's edge joins it", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: lineEnd(state, 12), insert: "\n> More." } });
      expect(shape(getMarkdownLiveBlocks(state))).toContain("callout 11-13");
      expectFresh(state);
    });

    it("removing a math block's closing $$ pairs its opener with the next one", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: state.doc.line(9).from, to: lineEnd(state, 9), insert: "y" } });
      // The opener on line 7 now runs to the single-line `$$ y = 2 $$` (line
      // 19). The callout inside keeps its own block: it is scanned first.
      expect(shape(getMarkdownLiveBlocks(state))).toEqual([
        "table 3-5",
        "mathBlock 7-19",
        "callout 11-12",
      ]);
      expectFresh(state);
    });

    it("a fence typed above pairs with the next one and changes everything after it", () => {
      const original = editor(RICH);
      let state = apply(original, { changes: { from: lineEnd(original, 1), insert: "\n```" } });
      // Lines 2-15 are code now (closed by the old opener), the old body is a
      // table, and the old closing fence opens one that runs to the end.
      expect(shape(getMarkdownLiveBlocks(state))).toEqual(["table 16-17"]);
      expectFresh(state);

      // Removing it again restores every block.
      state = apply(state, { changes: { from: lineEnd(state, 1), to: lineEnd(state, 2) } });
      expect(state.doc.toString()).toBe(RICH);
      expect(getMarkdownLiveBlocks(state)).toEqual(getMarkdownLiveBlocks(original));
      expectFresh(state);
    });

    it("an unclosed fence at the top excludes everything below it", () => {
      const state = apply(editor(RICH), { changes: { from: 0, insert: "~~~\n" } });
      expect(getMarkdownLiveBlocks(state)).toEqual([]);
      expectFresh(state);
    });

    it("deleting a fence's opener turns its body into a table", () => {
      let state = editor(RICH);
      state = apply(state, { changes: { from: state.doc.line(14).from, to: state.doc.line(15).from } });
      // Lines 14-15 are now the former body; the old closing fence opens a new,
      // unclosed one at line 16 that runs to the end.
      expect(shape(getMarkdownLiveBlocks(state))).toEqual([
        "table 3-5",
        "mathBlock 7-9",
        "callout 11-12",
        "table 14-15",
      ]);
      expectFresh(state);
    });
  });

  describe("edits that leave every block in place", () => {
    it("typing in a paragraph moves the blocks after it and keeps the ones before", () => {
      const state = editor(RICH);
      const before = getMarkdownLiveBlocks(state);
      const lineNumbers = getLiveBlockLineNumbers(state);
      // Into "Outro." would be after every block; type into the heading instead.
      const edited = apply(state, { changes: { from: 2, insert: "Big " } });
      const after = getMarkdownLiveBlocks(edited);
      expect(after.map((block) => block.from)).toEqual(before.map((block) => block.from + 4));
      expect(after.map((block) => block.source)).toEqual(before.map((block) => block.source));
      expect(liveBlocksMovedFrom(after)).toBe(before);
      expect(getLiveBlockLineNumbers(edited)).toBe(lineNumbers);
      expectFresh(edited);

      const late = apply(state, { changes: { from: state.doc.line(21).from, insert: "The " } });
      // Every block is before the edit: the very same objects.
      getMarkdownLiveBlocks(late).forEach((block, index) => expect(block).toBe(before[index]));
      expectFresh(late);
    });

    it("rescans when an inert edit changes the code blocks", () => {
      // Typing on the blank line makes the indented table a paragraph's
      // continuation instead of an indented code block.
      const doc = ["para", "", "    | a | b |", "    | - | - |"].join("\n");
      const state = editor(doc);
      expect(getMarkdownLiveBlocks(state)).toEqual([]);
      const edited = apply(state, { changes: { from: 5, insert: "x" } });
      expect(shape(getMarkdownLiveBlocks(edited))).toEqual(["table 3-4"]);
      expectFresh(edited);
    });

    it("rescans when the edited line gains block syntax", () => {
      const state = editor(RICH);
      // "Outro." (line 21) becomes a one-line math block.
      const edited = apply(state, {
        changes: { from: state.doc.line(21).from, to: state.doc.line(21).to, insert: "$$ o $$" },
      });
      expect(shape(getMarkdownLiveBlocks(edited)).at(-1)).toBe("mathBlock 21-21");
      expectFresh(edited);
    });

    it("matches a full scan through random edit sequences", () => {
      const vocabulary = [
        "", "", "Plain words.", "More plain words here.", "# Heading", "| a | b |", "| - | - |",
        "$$", "$$ m $$", "x = 1", "> [!note] Note", "> body", ">", "```", "~~~", "    indented",
        "- item", "  ```", ":::assets", "![[asset:0b0e2a3c-1111-4222-8333-944455556666]]", ":::",
        "![alt](https://x.test/a.png)", "![[Some note]]", "<div>", "1", ":::calc", "total = 1 * 2",
      ];
      const typed = ["a", "b", " ", "x", "|", "$", ">", "`", ":", "!", "[", "\n", "1.", "    ", "<"];
      let seed = 20261204;
      const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];

      for (let round = 0; round < 80; round += 1) {
        let state = editor(Array.from({ length: 5 + Math.floor(random() * 25) }, () => pick(vocabulary)).join("\n"));

        for (let step = 0; step < 20; step += 1) {
          const line = state.doc.line(1 + Math.floor(random() * state.doc.lines));
          const roll = random();
          const at = line.from + Math.floor(random() * (line.length + 1));
          const spec: TransactionSpec =
            roll < 0.6
              ? { changes: { from: at, insert: pick(typed) } }
              : roll < 0.8 && line.length > 0
                ? { changes: { from: line.from, to: line.from + 1 } }
                : roll < 0.9
                  ? { changes: { from: line.from, insert: `${pick(vocabulary)}\n` } }
                  : { selection: EditorSelection.cursor(at) };
          const previous = state;
          state = apply(state, spec);
          const freshState = editor(state.doc.toString());
          expect(getMarkdownLiveBlocks(state)).toEqual(getMarkdownLiveBlocks(freshState));
          expect([...getLiveBlockLineNumbers(state)]).toEqual([
            ...getLiveBlockLineNumbers(freshState),
          ]);

          // The inline Live pass reuses the container lines for moved blocks.
          if (liveBlocksMovedFrom(getMarkdownLiveBlocks(state))) {
            const containerLines = (doc: string) =>
              scanExtensionContainers(doc).map(({ startLine, endLine }) => [startLine, endLine]);
            expect(containerLines(state.doc.toString())).toEqual(
              containerLines(previous.doc.toString()),
            );
          }
        }
      }
    }, 30_000);
  });

  it("checks fence exclusion by position, as the parser places the fence", () => {
    // An indented fence in a list starts after the indentation: its opening
    // line is not excluded, its body is.
    const doc = ["- item", "  ```", "  | a | b |", "  | - | - |", "  ```", "", "| c | d |", "| - | - |"].join("\n");
    expect(shape(getMarkdownLiveBlocks(editor(doc)))).toEqual(["table 7-8"]);
  });

  it("leaves a fence inside a callout to the callout", () => {
    const doc = ["> [!note] Drawing", "> ```svg", "> <svg></svg>", "> ```"].join("\n");
    expect(shape(getMarkdownLiveBlocks(editor(doc)))).toEqual(["callout 1-4"]);
  });

  it("lets a callout run over a quoted fence (overlapping ranges)", () => {
    const doc = ["> [!note] Code", "> ```", "> $$", "> ```", "", "$$", "z", "$$"].join("\n");
    expect(shape(getMarkdownLiveBlocks(editor(doc)))).toEqual(["callout 1-4", "mathBlock 6-8"]);
  });

  it("draws a widget container (syntax.widgetContainers) as one block with its body", () => {
    // `pantry` is a widget container of the installed kitchen extension.
    const doc = ["Intro", ":::pantry", "### Fridge", "- Eggs", ":::", "", ":::pantry", "- unclosed"].join("\n");
    const blocks = getMarkdownLiveBlocks(editor(doc));
    const containers = blocks.filter((block) => block.kind === "extensionBlock");
    expect(shape(containers)).toEqual(["extensionBlock 2-5"]);
    expect(containers[0]).toMatchObject({ name: "pantry", body: "### Fridge\n- Eggs" });
    // An unclosed container stays source: its extent would be a guess.
    expect(blocks.some((block) => block.startLine === 7)).toBe(false);
  });

  it("handles empty and one-line documents", () => {
    expect(getMarkdownLiveBlocks(editor(""))).toEqual([]);
    expect(shape(getMarkdownLiveBlocks(editor("$$ a $$")))).toEqual(["mathBlock 1-1"]);
    expect(shape(getMarkdownLiveBlocks(editor("$$ a $$\n")))).toEqual(["mathBlock 1-1"]);
  });
});

describe("tables holding wiki links", () => {
  it("a labelled wiki link in the header row does not add a column", () => {
    // Read mode resolves `[[target|label]]` before it parses the table, so the
    // pipe belongs to the link there too.
    const doc = ["| [[doc:1|Name]] | Value |", "| --- | --- |", "| [[Title|shown]] | [[Other]] |"].join("\n");
    expect(shape(getMarkdownLiveBlocks(editor(doc)))).toEqual(["table 1-3"]);
  });

  it("a real third column still breaks a two-column header", () => {
    const doc = ["| a | b | c |", "| --- | --- |", "| 1 | 2 |"].join("\n");
    expect(getMarkdownLiveBlocks(editor(doc))).toEqual([]);
  });
});
