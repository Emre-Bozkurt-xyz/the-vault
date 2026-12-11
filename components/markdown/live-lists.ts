/**
 * Lists in the Markdown editor (docs/reference/editor.md, "Lists"):
 *
 * - typing `[] ` / `[ ] ` at a line's start or after a list marker makes a task;
 * - the task shortcut makes the selected lines tasks, or toggles a task;
 * - Backspace just after a task's box steps back to a plain item;
 * - Enter on an ordered task continues with a box;
 * - Tab / Shift-Tab move list items together with their children;
 * - Live mode lays list items out at a fixed step per nesting level, whatever
 *   the source indentation, with wrapped lines aligned to the item's text and
 *   blocks inside an item (paragraphs, code, images) at its content column;
 * - a code fence or image inserted with the caret in a list item continues
 *   that item instead of breaking the list.
 *
 * The pure text rules live in `lib/markdown/lists.ts`.
 */

import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  type Line,
  type StateCommand,
  type Text,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

import {
  indentBlockForListItem,
  parseListItemLine,
  planListIndent,
  taskBoxRemoval,
  taskConversionEdit,
  taskShorthandReplacement,
} from "@/lib/markdown/lists";
import { TASK_MARKER_PATTERN } from "@/lib/tasks/parse";

import { lineListContext } from "./list-syntax";
import { getLiveBlockLineNumbers } from "./live-blocks";
import { setTaskLinesStatus, toggleTaskAt } from "./live-tasks";

function frontmatterEndLine(doc: Text) {
  if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return 0;

  for (let number = 2; number <= Math.min(doc.lines, 400); number += 1) {
    if (doc.line(number).text.trim() === "---") return number;
  }

  return 0;
}

/** Lines list editing leaves alone: code, frontmatter, quotes. */
function isPlainTextLine(state: EditorState, line: Line, allowQuote = false) {
  if (line.number <= frontmatterEndLine(state.doc)) return false;
  const context = lineListContext(state, line);
  return !context.inCode && (allowQuote || !context.inQuote);
}

function quotePrefix(text: string) {
  return /^(?:[ \t]*>[ \t]?)*/.exec(text)?.[0] ?? "";
}

function isTaskLine(text: string) {
  const prefix = quotePrefix(text);
  return TASK_MARKER_PATTERN.test(text.slice(prefix.length).replace(/^[ \t]*/, ""));
}

// ---------------------------------------------------------------------------
// Task shorthand
// ---------------------------------------------------------------------------

/**
 * `[] ` → `- [ ] `. The typed space goes in first as ordinary typing, and the
 * conversion is its own undo step after it, so one undo gives back exactly
 * what was typed.
 */
export function createTaskShorthandInput(stopCapturing: () => void = () => {}) {
  /** Converts the caret's line when the text just before the caret is the shorthand. */
  const convert = (view: EditorView) => {
    const selection = view.state.selection.main;
    if (!selection.empty || view.state.readOnly) return false;

    const line = view.state.doc.lineAt(selection.head);
    const caret = selection.head - line.from;
    const replacement = caret <= 24 ? taskShorthandReplacement(line.text, caret) : null;
    if (!replacement || !isPlainTextLine(view.state, line)) return false;

    stopCapturing();
    view.dispatch({
      changes: { from: line.from, to: line.from + caret, insert: replacement.insert },
      selection: EditorSelection.cursor(line.from + replacement.insert.length),
      annotations: [isolateHistory.of("full"), Transaction.userEvent.of("input.task")],
      scrollIntoView: true,
    });
    stopCapturing();
    return true;
  };

  return [
    EditorView.inputHandler.of((view, from, to, text, insert) => {
      // Phone keyboards type through composition, which must not be rewritten
      // under them: those convert once the composition ends, below.
      if (text !== " " || from !== to || view.composing) return false;

      const line = view.state.doc.lineAt(from);
      const caret = from - line.from + 1;
      const typed = `${line.text.slice(0, caret - 1)} ${line.text.slice(caret - 1)}`;
      if (caret > 24 || !taskShorthandReplacement(typed, caret)) return false;

      view.dispatch(insert());
      convert(view);
      return true;
    }),
    EditorView.domEventHandlers({
      compositionend(_event, view) {
        // After CodeMirror has applied the composed text.
        window.setTimeout(() => {
          if (!view.composing) convert(view);
        }, 0);
        return false;
      },
    }),
  ];
}

// ---------------------------------------------------------------------------
// The task shortcut
// ---------------------------------------------------------------------------

/**
 * Makes the selected lines tasks; when they all are tasks already, toggles
 * them: one task through the same path as a click on its box (so `:done[…]`
 * stamping and repeating tasks behave the same), several to done together (or
 * back to open when all are done). False inside code, so the key keeps its
 * default there.
 */
export function toggleTaskCommand(view: EditorView): boolean {
  const { state } = view;
  if (state.readOnly) return false;

  const selection = state.selection.main;
  const first = state.doc.lineAt(selection.from);
  const last = state.doc.lineAt(selection.to);
  if (!isPlainTextLine(state, first, true)) return false;

  const filled: Line[] = [];
  for (let number = first.number; number <= last.number; number += 1) {
    const line = state.doc.line(number);
    if (line.text.trim()) filled.push(line);
  }

  // An empty line becomes an empty task; blank lines between others stay.
  const candidates = filled.length ? filled : [first];

  if (candidates.every((line) => isTaskLine(line.text))) {
    if (candidates.length === 1) {
      toggleTaskAt(view, candidates[0].from);
    } else {
      setTaskLinesStatus(view, candidates.map((line) => line.number));
    }
    return true;
  }

  const changes = candidates
    .filter((line) => !isTaskLine(line.text))
    .map((line) => {
      const edit = taskConversionEdit(line.text)!;
      return { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert };
    });
  const changeSet = state.changes(changes);

  view.dispatch({
    changes: changeSet,
    // A caret at a line's start lands after the new box.
    selection: state.selection.map(changeSet, 1),
    userEvent: "input.task",
    scrollIntoView: true,
  });
  return true;
}

// ---------------------------------------------------------------------------
// Backspace and Enter on tasks
// ---------------------------------------------------------------------------

/** Backspace just after a task's box: `- [ ] |` → `- |`. */
export function deleteTaskBoxBackward(view: EditorView): boolean {
  const { state } = view;
  const selection = state.selection.main;
  if (!selection.empty || state.selection.ranges.length > 1 || state.readOnly) return false;

  const line = state.doc.lineAt(selection.head);
  const edit = taskBoxRemoval(line.text, selection.head - line.from);
  if (!edit || !isPlainTextLine(state, line, true)) return false;

  view.dispatch({
    changes: { from: line.from + edit.from, to: line.from + edit.to },
    selection: EditorSelection.cursor(line.from + edit.from),
    userEvent: "delete.backward",
    scrollIntoView: true,
  });
  return true;
}

/**
 * Wraps the list-continuing Enter so a task always continues as a task:
 * CodeMirror continues `1. [ ] a` as a bare `2. `.
 */
export function continueTaskMarkup(command: StateCommand): StateCommand {
  return ({ state, dispatch }) => {
    let captured: Transaction | null = null;
    const handled = command({ state, dispatch: (transaction) => { captured = transaction; } });
    if (!handled || !captured) return handled;

    const transaction: Transaction = captured;
    const before = state.doc.lineAt(state.selection.main.head);
    const after = transaction.state;
    const head = after.selection.main.head;
    const newLine = after.doc.lineAt(head);
    const bare = parseListItemLine(newLine.text);

    if (
      state.selection.ranges.length === 1 &&
      isTaskLine(before.text) &&
      newLine.number === before.number + 1 &&
      head === newLine.to &&
      bare &&
      !bare.task &&
      bare.contentFrom === newLine.text.length
    ) {
      const box = after.changes({ from: head, insert: "[ ] " });
      dispatch(state.update({
        changes: transaction.changes.compose(box),
        selection: EditorSelection.cursor(head + 4),
        scrollIntoView: true,
        userEvent: "input",
      }));
      return true;
    }

    dispatch(transaction);
    return true;
  };
}

// ---------------------------------------------------------------------------
// Tab / Shift-Tab
// ---------------------------------------------------------------------------

/**
 * Tab (1) or Shift-Tab (-1) on list items. False outside a list (and in code),
 * so the editor's ordinary indentation runs there.
 */
export function indentListItems(direction: 1 | -1) {
  return (view: EditorView): boolean => {
    const { state } = view;
    if (state.readOnly) return false;

    const selection = state.selection.main;
    const first = state.doc.lineAt(selection.from);
    const last = state.doc.lineAt(selection.to > selection.from && state.doc.lineAt(selection.to).from === selection.to ? selection.to - 1 : selection.to);
    if (!isPlainTextLine(state, first)) return false;

    const lines = state.doc.toJSON();
    const edits = planListIndent(lines, first.number - 1, last.number - 1, direction);
    if (edits === null) return false;
    if (edits.length === 0) return true;

    const changes = state.changes(
      edits.map((edit) => {
        const line = state.doc.line(edit.line + 1);
        return { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert };
      }),
    );

    view.dispatch({
      changes,
      selection: state.selection.map(changes, 1),
      userEvent: direction === 1 ? "input.indent" : "delete.dedent",
      scrollIntoView: true,
    });
    return true;
  };
}

// ---------------------------------------------------------------------------
// Blocks inside list items
// ---------------------------------------------------------------------------

/**
 * The whitespace a block needs to continue the list item at `pos`: up to that
 * item's content column. Null outside a list item, in code or a quote.
 */
export function listItemContentPrefix(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  const context = lineListContext(state, line);
  if (!context.item || context.inCode || context.inQuote) return null;

  const itemLine = state.doc.lineAt(context.item.from);
  const item = parseListItemLine(itemLine.text);
  if (!item) return null;

  return item.indentText + " ".repeat(Math.max(1, item.contentColumn - item.indent));
}

/**
 * Inserts `block` (a code fence, an image line) as continuation content of
 * the list item the caret is in, on the line below the caret, indented to the
 * item's content column, so the list goes on around it. False when the caret
 * is not in a list item's text, and the caller inserts as usual.
 */
export function insertBlockInListItem(view: EditorView, block: string, cursorOffset: number | null): boolean {
  const { state } = view;
  const selection = state.selection.main;
  const line = state.doc.lineAt(selection.from);
  if (state.doc.lineAt(selection.to).number !== line.number) return false;
  if (!line.text.slice(0, selection.from - line.from).trim()) return false;

  const prefix = listItemContentPrefix(state, selection.from);
  if (prefix === null) return false;

  const rest = line.text.slice(selection.to - line.from);
  const restIndent = /^[ \t]*/.exec(rest)?.[0].length ?? 0;
  const indented = indentBlockForListItem(block.replace(/\n+$/, ""), prefix, cursorOffset);
  const insert = `\n${indented.text}${rest.trim() ? `\n${prefix}` : ""}`;
  const cursor = selection.from + 1 + (indented.cursorOffset ?? indented.text.length);

  view.dispatch({
    changes: { from: selection.from, to: selection.to + restIndent, insert },
    selection: EditorSelection.cursor(cursor),
    scrollIntoView: true,
    userEvent: "input",
  });
  view.focus();
  return true;
}

// ---------------------------------------------------------------------------
// Live layout
// ---------------------------------------------------------------------------

type ListLineLayout = {
  kind: "item" | "continuation";
  /** Item lines: nesting depth (0 at the top level). Continuation lines: the
   * number of items containing the line, which is the content column's level. */
  depth: number;
  /** Characters of leading whitespace Live mode hides (the layout indents). */
  hidden: number;
  code: boolean;
  /** Ordered items with three or more digits get a wider marker column. */
  markerDigits: number;
};

/** How Live mode lays out one line, or null for a line outside any list. */
export function listLineLayout(state: EditorState, line: Line): ListLineLayout | null {
  const indent = /^[ \t]*/.exec(line.text)?.[0].length ?? 0;
  if (indent === line.text.length) return null;

  const context = lineListContext(state, line);
  if (!context.item || context.inQuote) return null;

  if (context.startsItem) {
    const item = parseListItemLine(line.text);
    return {
      kind: "item",
      depth: context.levels - 1,
      hidden: indent,
      code: false,
      markerDigits: item?.ordered ? String(item.number).length : 0,
    };
  }

  let hidden = indent;

  if (context.inCode) {
    // Keep the code's own indentation: hide only the item's content column.
    const item = parseListItemLine(state.doc.lineAt(context.item.from).text);
    hidden = Math.min(indent, item?.contentFrom ?? 0);
  }

  return { kind: "continuation", depth: context.levels, hidden, code: context.inCode, markerDigits: 0 };
}

const hiddenIndent = Decoration.replace({});
const lineDecorationCache = new Map<string, Decoration>();

function layoutLineDecoration(layout: ListLineLayout) {
  const key = `${layout.kind}:${layout.depth}:${layout.code}:${layout.markerDigits}`;
  let decoration = lineDecorationCache.get(key);

  if (!decoration) {
    const style = [`--vault-list-depth: ${layout.depth}`];
    if (layout.markerDigits >= 3) style.push(`--list-marker-width: ${(layout.markerDigits + 1) * 0.62 + 0.4}em`);
    decoration = Decoration.line({
      class: layout.kind === "item" ? "vault-cm-list-item-line" : layout.code ? "vault-cm-list-continuation vault-cm-list-code" : "vault-cm-list-continuation",
      attributes: {
        style: style.join("; "),
        // Bullets cycle • ◦ ▪ by depth (CSS draws the glyph).
        "data-list-glyph": String(layout.depth % 3),
      },
    });
    lineDecorationCache.set(key, decoration);
  }

  return decoration;
}

function buildListLayout(view: EditorView): DecorationSet {
  const { state } = view;
  const ranges = [];
  const blockLines = getLiveBlockLineNumbers(state);
  const frontmatterEnd = frontmatterEndLine(state.doc);

  for (const { from, to } of view.visibleRanges) {
    for (let position = from; position <= to; ) {
      const line = state.doc.lineAt(position);

      if (line.number > frontmatterEnd && !blockLines.has(line.number)) {
        const layout = listLineLayout(state, line);

        if (layout) {
          ranges.push(layoutLineDecoration(layout).range(line.from));
          if (layout.hidden > 0) ranges.push(hiddenIndent.range(line.from, line.from + layout.hidden));
        }
      }

      position = line.to + 1;
    }
  }

  return Decoration.set(ranges, true);
}

/**
 * A caret never rests inside the whitespace Live mode hides at the start of a
 * list line, where typing would change the list's nesting without the author
 * seeing why: moving left out of an item's text goes on to the line above, and
 * a click to the left of an item lands at its start.
 */
const hiddenIndentCaret = EditorState.transactionFilter.of((transaction) => {
  if (transaction.docChanged || !transaction.selection) return transaction;

  const state = transaction.startState;
  const next = transaction.selection;
  let changed = false;

  const ranges = next.ranges.map((range, index) => {
    if (!range.empty) return range;
    const line = state.doc.lineAt(range.head);
    if (range.head === line.to) return range;
    const layout = listLineLayout(state, line);
    if (!layout || layout.hidden === 0 || range.head >= line.from + layout.hidden) return range;

    changed = true;
    const previous = state.selection.ranges[index]?.head ?? state.selection.main.head;
    const leavingBackward = previous === line.from + layout.hidden && line.number > 1;
    return EditorSelection.cursor(leavingBackward ? line.from - 1 : line.from + layout.hidden);
  });

  return changed ? [transaction, { selection: EditorSelection.create(ranges, next.mainIndex), sequential: true }] : transaction;
});

export function createLiveListLayoutExtension() {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.decorations = buildListLayout(view);
        }

        update(update: ViewUpdate) {
          if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
            this.decorations = buildListLayout(update.view);
          }
        }
      },
      { decorations: (plugin) => plugin.decorations },
    ),
    hiddenIndentCaret,
  ];
}
