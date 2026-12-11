import { describe, expect, it } from "vitest";

import {
  detectListIndentUnit,
  indentBlockForListItem,
  type LineEdit,
  listItemSubtreeEnd,
  parseListItemLine,
  planListIndent,
  taskBoxRemoval,
  taskConversionEdit,
  taskShorthandReplacement,
} from "./lists";

function apply(lines: string[], edits: LineEdit[] | null) {
  if (edits === null) return null;
  const next = [...lines];
  for (const edit of edits) {
    const text = next[edit.line];
    next[edit.line] = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  }
  return next;
}

function indent(markdown: string, line: number, direction: 1 | -1, toLine = line) {
  const lines = markdown.split("\n");
  return apply(lines, planListIndent(lines, line, toLine, direction))?.join("\n") ?? null;
}

describe("parseListItemLine", () => {
  it("reads bullets, ordered items and tasks", () => {
    expect(parseListItemLine("- a")).toMatchObject({ marker: "-", ordered: false, contentFrom: 2, contentColumn: 2, task: null });
    expect(parseListItemLine("  12. b")).toMatchObject({ indent: 2, marker: "12.", number: 12, delimiter: ".", contentFrom: 6, contentColumn: 6 });
    expect(parseListItemLine("\t* c")?.indent).toBe(4);
    expect(parseListItemLine("- [x] done")?.task).toEqual({ status: "x", from: 2, to: 5 });
    expect(parseListItemLine("1) [ ] ordered task")?.task?.status).toBe(" ");
  });

  it("is not fooled by rules, emphasis or plain text", () => {
    expect(parseListItemLine("---")).toBeNull();
    expect(parseListItemLine("- - -")).toBeNull();
    expect(parseListItemLine("*emphasis*")).toBeNull();
    expect(parseListItemLine("1.5 apples")).toBeNull();
    expect(parseListItemLine("text")).toBeNull();
  });

  it("treats a bare marker as an empty item", () => {
    expect(parseListItemLine("-")).toMatchObject({ contentFrom: 1, contentColumn: 2 });
    expect(parseListItemLine("- ")).toMatchObject({ contentFrom: 2, contentColumn: 2 });
  });
});

describe("taskShorthandReplacement", () => {
  it("turns [] and [ ] at a line's start into a task", () => {
    expect(taskShorthandReplacement("[] ", 3)).toEqual({ from: 0, to: 3, insert: "- [ ] " });
    expect(taskShorthandReplacement("[ ] ", 4)).toEqual({ from: 0, to: 4, insert: "- [ ] " });
    expect(taskShorthandReplacement("  [] ", 5)).toEqual({ from: 0, to: 5, insert: "  - [ ] " });
  });

  it("completes a box typed after a marker, keeping ordered items ordered", () => {
    expect(taskShorthandReplacement("- [] ", 5)?.insert).toBe("- [ ] ");
    expect(taskShorthandReplacement("* [] ", 5)?.insert).toBe("* [ ] ");
    expect(taskShorthandReplacement("1. [] ", 6)?.insert).toBe("1. [ ] ");
    expect(taskShorthandReplacement("\t+ [ ] ", 7)).toBeNull();
  });

  it("keeps text after the caret", () => {
    expect(taskShorthandReplacement("[] buy milk", 3)).toEqual({ from: 0, to: 3, insert: "- [ ] " });
  });

  it("ignores everything else", () => {
    expect(taskShorthandReplacement("- [ ] ", 6)).toBeNull();
    expect(taskShorthandReplacement("a [] ", 5)).toBeNull();
    expect(taskShorthandReplacement("[x] ", 4)).toBeNull();
    expect(taskShorthandReplacement("[]", 2)).toBeNull();
    expect(taskShorthandReplacement("> [] ", 5)).toBeNull();
    expect(taskShorthandReplacement("[]  ", 4)).toBeNull();
  });
});

describe("taskConversionEdit", () => {
  const convert = (text: string) => {
    const edit = taskConversionEdit(text);
    return edit && text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  };

  it("gives list items a box", () => {
    expect(convert("- a")).toBe("- [ ] a");
    expect(convert("  1. a")).toBe("  1. [ ] a");
    expect(convert("-   spaced")).toBe("- [ ] spaced");
    expect(convert("- ")).toBe("- [ ] ");
  });

  it("makes paragraphs, headings and empty lines task items", () => {
    expect(convert("plain")).toBe("- [ ] plain");
    expect(convert("  indented")).toBe("  - [ ] indented");
    expect(convert("## Heading")).toBe("- [ ] Heading");
    expect(convert("")).toBe("- [ ] ");
    expect(convert("> quoted")).toBe("> - [ ] quoted");
  });

  it("leaves tasks to be toggled", () => {
    expect(taskConversionEdit("- [ ] a")).toBeNull();
    expect(taskConversionEdit("1. [x] a")).toBeNull();
  });
});

describe("taskBoxRemoval", () => {
  it("steps an empty task back to a plain item", () => {
    expect(taskBoxRemoval("- [ ] ", 6)).toEqual({ from: 2, to: 6, insert: "" });
    expect(taskBoxRemoval("- [ ]", 5)).toEqual({ from: 2, to: 5, insert: "" });
    expect(taskBoxRemoval("  1. [x] ", 9)).toEqual({ from: 5, to: 9, insert: "" });
  });

  it("works with the caret right after the box of a task with text", () => {
    expect(taskBoxRemoval("- [ ] text", 6)).toEqual({ from: 2, to: 6, insert: "" });
  });

  it("does nothing elsewhere on the line", () => {
    expect(taskBoxRemoval("- [ ] text", 8)).toBeNull();
    expect(taskBoxRemoval("- [ ] ", 2)).toBeNull();
    expect(taskBoxRemoval("- plain", 2)).toBeNull();
  });
});

describe("detectListIndentUnit", () => {
  it("defaults to two spaces", () => {
    expect(detectListIndentUnit(["- a", "- b"], 0)).toBe("  ");
  });

  it("follows the step the list already uses", () => {
    expect(detectListIndentUnit(["- a", "    - b", "        - c", "- d"], 3)).toBe("    ");
    expect(detectListIndentUnit(["- a", "\t- b", "- c"], 2)).toBe("\t");
  });

  it("prefers bullet steps over the width an ordered marker forces", () => {
    expect(detectListIndentUnit(["1. a", "   - b", "     - c"], 0)).toBe("  ");
    expect(detectListIndentUnit(["1. a", "   1. b"], 0)).toBe("   ");
  });
});

describe("listItemSubtreeEnd", () => {
  it("covers children, continuation lines and blank lines between them", () => {
    const lines = ["- a", "  - b", "", "    more", "  - c", "- d"];
    expect(listItemSubtreeEnd(lines, 0)).toBe(4);
    expect(listItemSubtreeEnd(lines, 1)).toBe(3);
    expect(listItemSubtreeEnd(lines, 5)).toBe(5);
  });

  it("includes a lazy continuation line but not a later paragraph", () => {
    expect(listItemSubtreeEnd(["- a", "lazy", "", "para"], 0)).toBe(1);
  });
});

describe("planListIndent", () => {
  it("nests an item under the one before it, with its children", () => {
    expect(indent("- a\n- b\n  - c\n- d", 1, 1)).toBe("- a\n  - b\n    - c\n- d");
  });

  it("cannot nest the first item of a list, but still handles the key", () => {
    const lines = ["- a", "- b"];
    expect(planListIndent(lines, 0, 0, 1)).toEqual([]);
  });

  it("falls back outside a list", () => {
    expect(planListIndent(["para", "more"], 0, 0, 1)).toBeNull();
  });

  it("indents as deep as the parent's content column needs", () => {
    expect(indent("10. a\n11. b", 1, 1)).toBe("10. a\n    1. b");
  });

  it("uses the unit the list already uses", () => {
    expect(indent("- a\n    - b\n- c\n- d", 3, 1)).toBe("- a\n    - b\n- c\n    - d");
    expect(indent("- a\n\t- b\n- c\n- d", 3, 1)).toBe("- a\n\t- b\n- c\n\t- d");
  });

  it("outdents an item with its children, and following siblings become its children", () => {
    expect(indent("- a\n  - b\n    - c\n  - d", 1, -1)).toBe("- a\n- b\n  - c\n  - d");
  });

  it("cannot outdent a top-level item", () => {
    expect(planListIndent(["- a"], 0, 0, -1)).toEqual([]);
  });

  it("moves every selected item, each with its subtree, once", () => {
    expect(indent("- a\n- b\n  - c\n- d\n- e", 1, 1, 3)).toBe("- a\n  - b\n    - c\n  - d\n- e");
  });

  it("indents the item a continuation line belongs to", () => {
    expect(indent("- a\n- b\n  more", 2, 1)).toBe("- a\n  - b\n    more");
  });

  it("leaves blank lines alone", () => {
    expect(indent("- a\n- b\n\n  para\n- c", 1, 1)).toBe("- a\n  - b\n\n    para\n- c");
  });

  it("renumbers ordered lists it changes", () => {
    expect(indent("1. a\n2. b\n3. c\n4. d", 2, 1)).toBe("1. a\n2. b\n   1. c\n3. d");
    expect(indent("1. a\n   1. b\n   2. c\n2. d", 2, -1)).toBe("1. a\n   1. b\n2. c\n3. d");
  });

  it("joins an existing sublist with the next number", () => {
    expect(indent("1. a\n   1. x\n2. b", 2, 1)).toBe("1. a\n   1. x\n   2. b");
  });

  it("keeps a list numbered all alike that way", () => {
    expect(indent("1. a\n1. b\n1. c\n1. d", 3, 1)).toBe("1. a\n1. b\n1. c\n   1. d");
    expect(indent("1. a\n   1. x\n   1. y\n1. b", 3, 1)).toBe("1. a\n   1. x\n   1. y\n   1. b");
  });

  it("does not renumber bullets or mixed lists", () => {
    expect(indent("- a\n- b\n1. c", 1, 1)).toBe("- a\n  - b\n1. c");
  });
});

describe("indentBlockForListItem", () => {
  it("prefixes every line, blank ones included, and maps the cursor", () => {
    const fence = indentBlockForListItem("```\n\n```", "  ", 3);
    expect(fence.text).toBe("  ```\n  \n  ```");
    expect(fence.cursorOffset).toBe(5);
  });

  it("handles a single line", () => {
    expect(indentBlockForListItem("![a](b)", "    ", null)).toEqual({ text: "    ![a](b)", cursorOffset: null });
  });
});
