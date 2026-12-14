import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { getHiddenFrontmatterEndLine } from "./completion-context";
import { createLiveGapExtension, firstVisibleLine, isClosedLine, nextShownLine } from "./live-gaps";

/**
 * A Live state with the caret at `|`; `excluded` lines are drawn elsewhere,
 * as is hidden frontmatter.
 */
function stateOf(source: string, excluded: number[] = []) {
  const lines = new Set(excluded);
  const state = EditorState.create({
    doc: source.replace("|", ""),
    selection: { anchor: Math.max(0, source.indexOf("|")) },
    extensions: [
      markdown(),
      createLiveGapExtension({
        excludedLines: (current) => {
          const hidden = getHiddenFrontmatterEndLine(current.doc);
          return new Set([...lines, ...Array.from({ length: hidden }, (_, index) => index + 1)]);
        },
        hiddenFrontmatterEnd: (current) => getHiddenFrontmatterEndLine(current.doc),
      }),
    ],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** 1-based numbers of the lines Live gives no height. */
function closed(source: string, excluded: number[] = []) {
  const state = stateOf(source, excluded);
  return Array.from({ length: state.doc.lines }, (_, index) => index + 1).filter((number) =>
    isClosedLine(state, state.doc.line(number)),
  );
}

describe("Live gaps", () => {
  it("closes one blank line between blocks and after the last", () => {
    expect(closed("|a\n\nb\n\n\nc\n")).toEqual([2, 5, 7]);
    expect(closed("|- a\n\n- b\n\n  more")).toEqual([2, 4]);
    expect(closed("|> a\n>\n> b")).toEqual([2]);
  });

  it("leaves further blank lines open: the last closes between blocks, the first at the end", () => {
    expect(closed("|a\n\n\n\nb")).toEqual([4]);
    expect(closed("|a\n\n\n\n")).toEqual([2]);
    expect(closed("|> a\n>\n>\n> b")).toEqual([3]);
  });

  it("keeps blank lines above the first text open", () => {
    expect(closed("\n\n|a\n\nb")).toEqual([4]);
    // A block drawn elsewhere is still the document's text.
    expect(closed("|![i](a.png)\n\nb", [1])).toEqual([2]);
  });

  it("keeps the line the caret is on", () => {
    expect(closed("a\n\n|\n\nb")).toEqual([4]);
    expect(closed("a\n\nb\n|\nc")).toEqual([2]);
    expect(closed("a\n\n|")).toEqual([2]);
  });

  it("keeps blank lines that are content or drawn elsewhere", () => {
    expect(closed("|```\na\n\nb\n```")).toEqual([]);
    expect(closed("|a\n\nb", [2])).toEqual([]);
  });

  it("keeps an empty document's lines", () => {
    expect(closed("|")).toEqual([]);
    expect(closed("|\n\n")).toEqual([]);
  });

  it("closes a setext underline unless the caret is in the heading", () => {
    expect(closed("Title\n===\n\n|text")).toEqual([2, 3]);
    expect(closed("|Title\n===\n\ntext")).toEqual([3]);
  });

  it("steps over closed gaps, and to the document's edge past the last block", () => {
    const state = stateOf("|a\n\nb\n\n");
    expect(nextShownLine(state, 1, true)?.number).toBe(3);
    expect(nextShownLine(state, 3, false)?.number).toBe(1);
    expect(nextShownLine(state, 3, true)?.number).toBe(5);
    expect(nextShownLine(state, 5, true)).toBeNull();
    expect(nextShownLine(state, 1, false)).toBeNull();
    // A single closed line at the end is where a new block starts.
    expect(nextShownLine(stateOf("|a\n"), 1, true)?.number).toBe(2);
  });

  it("never steps into hidden frontmatter", () => {
    const state = stateOf("---\nt: 1\n---\n\n\n|Text\n\nMore");
    expect(firstVisibleLine(state)).toBe(5);
    expect(closed("---\nt: 1\n---\n\n\n|Text\n\nMore")).toEqual([7]);
    expect(nextShownLine(state, 6, false)?.number).toBe(5);
    expect(nextShownLine(state, 5, false)).toBeNull();
    expect(nextShownLine(state, 1, true)?.number).toBe(5);
  });

  it("hides the frontmatter and the blank line after it, keeping an empty body's line", () => {
    const hidden = (source: string) => getHiddenFrontmatterEndLine(stateOf(source).doc);
    expect(hidden("---\na: 1\n---\n\nText")).toBe(4);
    expect(hidden("---\na: 1\n---\nText")).toBe(3);
    expect(hidden("---\na: 1\n---\n")).toBe(3);
    expect(hidden("---\na: 1\n---\n\n")).toBe(4);
    expect(hidden("Text")).toBe(0);
  });
});
