import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { createLiveGapExtension, isClosedLine, nextShownLine } from "./live-gaps";

/** A Live state with the caret at `|`; `excluded` lines are drawn elsewhere. */
function stateOf(source: string, excluded: number[] = []) {
  const lines = new Set(excluded);
  const state = EditorState.create({
    doc: source.replace("|", ""),
    selection: { anchor: Math.max(0, source.indexOf("|")) },
    extensions: [markdown(), createLiveGapExtension({ excludedLines: () => lines })],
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
  it("closes blank lines between, around and after blocks", () => {
    expect(closed("|a\n\nb\n\n\nc\n")).toEqual([2, 4, 5, 7]);
    expect(closed("|- a\n\n- b\n\n  more")).toEqual([2, 4]);
    expect(closed("|> a\n>\n> b")).toEqual([2]);
  });

  it("keeps the line the caret is on", () => {
    expect(closed("a\n\n|\n\nb")).toEqual([2, 4]);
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

  it("steps from block to block, and to the document's edge past the last", () => {
    const state = stateOf("|a\n\n\nb\n\n");
    expect(nextShownLine(state, 1, true)?.number).toBe(4);
    expect(nextShownLine(state, 4, false)?.number).toBe(1);
    expect(nextShownLine(state, 4, true)?.number).toBe(6);
    expect(nextShownLine(state, 6, true)).toBeNull();
  });
});
