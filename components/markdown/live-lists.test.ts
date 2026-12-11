import { insertNewlineContinueMarkupCommand, markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { lineListContext } from "./list-syntax";
import {
  continueTaskMarkup,
  deleteTaskBoxBackward,
  indentListItems,
  insertBlockInListItem,
  listItemContentPrefix,
  listLineLayout,
  toggleTaskCommand,
} from "./live-lists";
import { taskAuthoringEnabled } from "./live-tasks";

/** A state with the caret at `|` (or a selection between two `|`). */
function stateOf(source: string, tasks = false) {
  const marks = [...source.matchAll(/\|/g)].map((match, index) => match.index - index);
  const doc = source.replace(/\|/g, "");
  const state = EditorState.create({
    doc,
    selection: marks.length === 2 ? EditorSelection.range(marks[0], marks[1]) : EditorSelection.cursor(marks[0] ?? doc.length),
    extensions: [markdown(), taskAuthoringEnabled.of(tasks)],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** Enough of a view for commands that only read state and dispatch. */
function fakeView(source: string, tasks = false) {
  const view = {
    state: stateOf(source, tasks),
    dispatch(spec: TransactionSpec) {
      view.state = view.state.update(spec).state;
    },
    focus() {},
  };
  return view as unknown as EditorView & { state: EditorState };
}

function withCaret(state: EditorState) {
  const { head } = state.selection.main;
  const doc = state.doc.toString();
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
}

describe("toggleTaskCommand", () => {
  it("makes a list item, a paragraph or an empty line a task", () => {
    for (const [before, after] of [
      ["- a|", "- [ ] a|"],
      ["1. a|", "1. [ ] a|"],
      ["plain|", "- [ ] plain|"],
      ["|", "- [ ] |"],
    ]) {
      const view = fakeView(before);
      expect(toggleTaskCommand(view)).toBe(true);
      expect(withCaret(view.state)).toBe(after);
    }
  });

  it("toggles a task, stamping :done when Tasks is on", () => {
    const view = fakeView("- [ ] a|");
    toggleTaskCommand(view);
    expect(view.state.doc.toString()).toBe("- [x] a");
    toggleTaskCommand(view);
    expect(view.state.doc.toString()).toBe("- [ ] a");

    const stamped = fakeView("- [ ] a|", true);
    toggleTaskCommand(stamped);
    expect(stamped.state.doc.toString()).toMatch(/^- \[x\] a :done\[\d{4}-\d{2}-\d{2}\]$/);
  });

  it("converts the lines of a selection, or completes them together", () => {
    const mixed = fakeView("|- [ ] a\n- b\n\nc|");
    toggleTaskCommand(mixed);
    expect(mixed.state.doc.toString()).toBe("- [ ] a\n- [ ] b\n\n- [ ] c");

    const tasks = fakeView("|- [ ] a\n- [x] b|");
    toggleTaskCommand(tasks);
    expect(tasks.state.doc.toString()).toBe("- [x] a\n- [x] b");
    toggleTaskCommand(tasks);
    expect(tasks.state.doc.toString()).toBe("- [ ] a\n- [ ] b");
  });

  it("leaves code alone", () => {
    const view = fakeView("```\n- a|\n```");
    expect(toggleTaskCommand(view)).toBe(false);
    expect(view.state.doc.toString()).toBe("```\n- a\n```");
  });
});

describe("deleteTaskBoxBackward", () => {
  it("steps an empty task back to a bullet", () => {
    const view = fakeView("- a\n  - [ ] |");
    expect(deleteTaskBoxBackward(view)).toBe(true);
    expect(withCaret(view.state)).toBe("- a\n  - |");
  });

  it("does nothing in code or away from the box", () => {
    expect(deleteTaskBoxBackward(fakeView("```\n- [ ] |\n```"))).toBe(false);
    expect(deleteTaskBoxBackward(fakeView("- [ ] ab|"))).toBe(false);
  });
});

describe("continueTaskMarkup", () => {
  const enter = continueTaskMarkup(insertNewlineContinueMarkupCommand({ nonTightLists: false }));
  const press = (source: string) => {
    const view = fakeView(source);
    enter(view);
    return withCaret(view.state);
  };

  it("continues tasks, ordered ones included", () => {
    expect(press("- [ ] a|")).toBe("- [ ] a\n- [ ] |");
    expect(press("1. [x] a|")).toBe("1. [x] a\n2. [ ] |");
  });

  it("leaves plain items as they were", () => {
    expect(press("1. a|")).toBe("1. a\n2. |");
    expect(press("- a|")).toBe("- a\n- |");
  });
});

describe("indentListItems", () => {
  it("moves an item with its children and keeps the caret on it", () => {
    const view = fakeView("- a\n- b|\n  - c");
    expect(indentListItems(1)(view)).toBe(true);
    expect(withCaret(view.state)).toBe("- a\n  - b|\n    - c");
    expect(indentListItems(-1)(view)).toBe(true);
    expect(withCaret(view.state)).toBe("- a\n- b|\n  - c");
  });

  it("falls through outside a list and in code", () => {
    expect(indentListItems(1)(fakeView("para|"))).toBe(false);
    expect(indentListItems(1)(fakeView("- a\n  ```\n  - b|\n  ```"))).toBe(false);
  });

  it("handles every line of a multi-line selection", () => {
    const view = fakeView("- a\n|- b\n- c|\n- d");
    indentListItems(1)(view);
    expect(view.state.doc.toString()).toBe("- a\n  - b\n  - c\n- d");
  });
});

describe("listLineLayout", () => {
  const layouts = (source: string) => {
    const state = stateOf(source);
    return Array.from({ length: state.doc.lines }, (_, index) => {
      const layout = listLineLayout(state, state.doc.line(index + 1));
      return layout && `${layout.kind}:${layout.depth}:${layout.hidden}`;
    });
  };

  it("gives items a depth whatever their source indentation", () => {
    expect(layouts("- a\n  - b\n    - c")).toEqual(["item:0:0", "item:1:2", "item:2:4"]);
    expect(layouts("- a\n    - b\n        - c")).toEqual(["item:0:0", "item:1:4", "item:2:8"]);
    expect(layouts("- a\n\t- b")).toEqual(["item:0:0", "item:1:1"]);
  });

  it("puts content lines at their item's content column", () => {
    expect(layouts("- a\n  more\n\n  - b\n    ```js\n      x\n    ```")).toEqual([
      "item:0:0",
      "continuation:1:2",
      null,
      "item:1:2",
      "continuation:2:4",
      // Code keeps its own indentation beyond the item's.
      "continuation:2:4",
      "continuation:2:4",
    ]);
  });

  it("ignores lines outside lists and in quotes", () => {
    expect(layouts("para\n> - quoted")).toEqual([null, null]);
  });
});

describe("blocks in list items", () => {
  it("finds the content column of the item at a position", () => {
    const state = stateOf("- a\n  - b|");
    expect(listItemContentPrefix(state, state.selection.main.head)).toBe("    ");
    expect(lineListContext(state, state.doc.line(2)).levels).toBe(2);
    expect(listItemContentPrefix(stateOf("para|"), 4)).toBeNull();
  });

  it("inserts a code fence as the item's continuation", () => {
    const view = fakeView("- a\n  - b|\n- c");
    expect(insertBlockInListItem(view, "```\n\n```", 3)).toBe(true);
    expect(withCaret(view.state)).toBe("- a\n  - b\n    ```|\n    \n    ```\n- c");
  });

  it("splits the item's text around an image", () => {
    const view = fakeView("- one |two");
    insertBlockInListItem(view, "![a](https://x/y.png)\n", null);
    expect(withCaret(view.state)).toBe("- one \n  ![a](https://x/y.png)|\n  two");
  });

  it("leaves the caret's line alone outside a list item's text", () => {
    expect(insertBlockInListItem(fakeView("para|"), "```\n\n```", 3)).toBe(false);
    expect(insertBlockInListItem(fakeView("- a\n|"), "```\n\n```", 3)).toBe(false);
  });
});
