import { markdown } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  caretToolbarState,
  createToolbarCaretStore,
  insertMenuLabel,
  lineListStyle,
  lineTextStyle,
  listStyleSteps,
  paragraphChanges,
  textStyleSteps,
} from "./toolbar-state";

function stateWithCaret(doc: string, anchor: number, head = anchor) {
  return EditorState.create({
    doc,
    selection: EditorSelection.single(anchor, head),
    extensions: [markdown()],
  });
}

describe("lineTextStyle", () => {
  it.each([
    ["Plain text", "paragraph"],
    ["", "paragraph"],
    ["# Title", "heading1"],
    ["## Section", "heading2"],
    ["### Sub", "heading3"],
    ["#### Deep", "heading4"],
    ["###### Deepest", "heading6"],
    ["##", "heading2"],
    ["  ## Indented", "heading2"],
    ["#hashtag", "paragraph"],
    ["####### Seven", "paragraph"],
    ["> Quoted", "blockquote"],
    ["> ## Quoted heading", "blockquote"],
    ["- # Bullet with hash", "paragraph"],
  ])("%j is %s", (text, style) => {
    expect(lineTextStyle(text)).toBe(style);
  });
});

describe("lineListStyle", () => {
  it.each([
    ["- item", "bulletList"],
    ["* item", "bulletList"],
    ["  + nested", "bulletList"],
    ["1. first", "orderedList"],
    ["12) twelfth", "orderedList"],
    ["- [ ] todo", "taskList"],
    ["- [x] done", "taskList"],
    ["Plain", null],
    ["-dash", null],
    ["# Heading", null],
  ])("%j is %s", (text, style) => {
    expect(lineListStyle(text)).toBe(style);
  });
});

describe("caretToolbarState", () => {
  const doc = "# Title\n\nBody\n- [ ] task\n> quote\n```sh\n# comment\n```";

  it("reads the line holding the caret", () => {
    expect(caretToolbarState(stateWithCaret(doc, 3))).toEqual({
      textStyle: "heading1",
      listStyle: null,
      multiLine: false,
    });
    expect(caretToolbarState(stateWithCaret(doc, doc.indexOf("task")))).toMatchObject({
      textStyle: "paragraph",
      listStyle: "taskList",
    });
    expect(caretToolbarState(stateWithCaret(doc, doc.indexOf("quote"))).textStyle).toBe("blockquote");
  });

  it("follows the selection's head and notes a multi-line selection", () => {
    const state = stateWithCaret(doc, 0, doc.indexOf("quote"));
    expect(caretToolbarState(state)).toEqual({ textStyle: "blockquote", listStyle: null, multiLine: true });
  });

  it("does not read a comment in a code block as a heading", () => {
    expect(caretToolbarState(stateWithCaret(doc, doc.indexOf("comment"))).textStyle).toBe("paragraph");
  });
});

describe("createToolbarCaretStore", () => {
  it("notifies only when the state changes", () => {
    const store = createToolbarCaretStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.set({ textStyle: "paragraph", listStyle: null, multiLine: false });
    expect(calls).toBe(0);
    store.set({ textStyle: "heading2", listStyle: null, multiLine: false });
    store.set({ textStyle: "heading2", listStyle: null, multiLine: false });
    expect(calls).toBe(1);
    expect(store.getSnapshot().textStyle).toBe("heading2");
  });
});

describe("paragraphChanges", () => {
  function applyParagraph(doc: string, from: number, to = from) {
    const state = stateWithCaret(doc, from, to);
    return state.update({ changes: paragraphChanges(state) }).state.doc.toString();
  }

  it("strips heading and quote markers from the selected lines", () => {
    expect(applyParagraph("## Section", 4)).toBe("Section");
    expect(applyParagraph("> Quoted", 4)).toBe("Quoted");
    expect(applyParagraph("> ## Both", 4)).toBe("Both");
    expect(applyParagraph("# One\n> Two\nThree", 0, 12)).toBe("One\nTwo\nThree");
  });

  it("leaves lists and plain lines alone", () => {
    expect(applyParagraph("- item", 3)).toBe("- item");
    expect(applyParagraph("  plain", 3)).toBe("  plain");
  });
});

describe("textStyleSteps", () => {
  it("does nothing when a single line already has the style", () => {
    expect(textStyleSteps("heading2", "heading2", false)).toEqual([]);
    expect(textStyleSteps("blockquote", "blockquote", false)).toEqual([]);
  });

  it("applies the style directly from a paragraph or another heading", () => {
    expect(textStyleSteps("paragraph", "heading2", false)).toEqual(["heading2"]);
    expect(textStyleSteps("heading1", "heading3", false)).toEqual(["heading3"]);
    expect(textStyleSteps("heading5", "heading2", false)).toEqual(["heading2"]);
  });

  it("clears a quote before a heading and a heading before a quote", () => {
    expect(textStyleSteps("blockquote", "heading1", false)).toEqual(["paragraph", "heading1"]);
    expect(textStyleSteps("heading2", "blockquote", false)).toEqual(["paragraph", "blockquote"]);
  });

  it("always clears first across several lines", () => {
    expect(textStyleSteps("heading2", "heading2", true)).toEqual(["paragraph", "heading2"]);
  });

  it("makes a paragraph by clearing", () => {
    expect(textStyleSteps("heading1", "paragraph", false)).toEqual(["paragraph"]);
  });
});

describe("listStyleSteps", () => {
  it("toggles or switches lists through the existing formats", () => {
    expect(listStyleSteps(null, "bulletList")).toEqual(["bulletList"]);
    expect(listStyleSteps("bulletList", "bulletList")).toEqual(["bulletList"]);
    expect(listStyleSteps("bulletList", "orderedList")).toEqual(["orderedList"]);
    expect(listStyleSteps("taskList", "bulletList")).toEqual(["taskList", "bulletList"]);
  });
});

describe("insertMenuLabel", () => {
  it("drops the leading Insert the menu already says", () => {
    expect(insertMenuLabel("Insert calendar")).toBe("Calendar");
    expect(insertMenuLabel("insert calc block")).toBe("Calc block");
    expect(insertMenuLabel("Ingredient card")).toBe("Ingredient card");
    expect(insertMenuLabel("Insert")).toBe("Insert");
  });
});
