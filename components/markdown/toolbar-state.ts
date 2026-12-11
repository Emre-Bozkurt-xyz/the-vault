/**
 * What the formatting toolbar (`MarkdownToolbar.tsx`) shows and does, kept out
 * of the component so it is testable without a browser.
 *
 * The toolbar's Text and List menus reflect the line holding the caret. That
 * state is derived here from the editor state on selection and document
 * changes and kept in a tiny external store, so only the toolbar re-renders as
 * the caret moves, never the whole editor.
 */
import type { ChangeSpec, EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { codeFenceAt } from "@/components/markdown/code-fences";
import type { MarkdownFormat } from "@/components/markdown/MarkdownToolbar";

/** A line's block style, as the Text menu names it. */
export type TextStyle =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "blockquote";

/** The styles the Text menu offers (headings 4-6 show but are not offered). */
export type TextMenuStyle = Extract<
  TextStyle,
  "paragraph" | "heading1" | "heading2" | "heading3" | "blockquote"
>;

export type ListStyle = Extract<MarkdownFormat, "bulletList" | "orderedList" | "taskList">;

export type ToolbarCaretState = {
  textStyle: TextStyle;
  listStyle: ListStyle | null;
  /** The selection spans more than one line. */
  multiLine: boolean;
};

export const initialToolbarCaretState: ToolbarCaretState = {
  textStyle: "paragraph",
  listStyle: null,
  multiLine: false,
};

const headingStyles = [
  "heading1",
  "heading2",
  "heading3",
  "heading4",
  "heading5",
  "heading6",
] as const satisfies readonly TextStyle[];

/** The block style of one line of Markdown source. */
export function lineTextStyle(text: string): TextStyle {
  if (/^ {0,3}>/.test(text)) return "blockquote";
  const heading = text.match(/^ {0,3}(#{1,6})(?=\s|$)/);
  if (heading) return headingStyles[heading[1].length - 1];
  return "paragraph";
}

/** The list type of one line of Markdown source, or null outside a list. */
export function lineListStyle(text: string): ListStyle | null {
  if (/^\s*[-*+]\s+\[[ xX/-]\](?=\s|$)/.test(text)) return "taskList";
  if (/^\s*[-*+](?=\s|$)/.test(text)) return "bulletList";
  if (/^\s*\d{1,9}[.)](?=\s|$)/.test(text)) return "orderedList";
  return null;
}

/** The toolbar state for the line holding the caret (the main selection's head). */
export function caretToolbarState(state: EditorState): ToolbarCaretState {
  const selection = state.selection.main;
  const line = state.doc.lineAt(selection.head);
  const multiLine = state.doc.lineAt(selection.anchor).number !== line.number;
  // A `# comment` inside a fenced code block is code, not a heading.
  if (codeFenceAt(state, line.from)) {
    return { textStyle: "paragraph", listStyle: null, multiLine };
  }
  return {
    textStyle: lineTextStyle(line.text),
    listStyle: lineListStyle(line.text),
    multiLine,
  };
}

function sameCaretState(a: ToolbarCaretState, b: ToolbarCaretState) {
  return a.textStyle === b.textStyle && a.listStyle === b.listStyle && a.multiLine === b.multiLine;
}

export type ToolbarCaretStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ToolbarCaretState;
  set: (next: ToolbarCaretState) => void;
};

/** A `useSyncExternalStore` store; `set` notifies only on a real change. */
export function createToolbarCaretStore(): ToolbarCaretStore {
  let current = initialToolbarCaretState;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => current,
    set: (next) => {
      if (sameCaretState(current, next)) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Keeps `store` in step with the caret's line. */
export function toolbarCaretSync(store: ToolbarCaretStore): Extension {
  return EditorView.updateListener.of((update) => {
    if (update.selectionSet || update.docChanged || update.focusChanged) {
      store.set(caretToolbarState(update.state));
    }
  });
}

/**
 * Changes that make the selected lines plain paragraphs: each loses its
 * blockquote markers and heading marker. List markers stay (lists are the List
 * menu's business).
 */
export function paragraphChanges(state: EditorState): ChangeSpec[] {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const changes: ChangeSpec[] = [];
  for (let number = first; number <= last; number += 1) {
    const line = state.doc.line(number);
    const prefix = line.text.match(/^ {0,3}(?:> ?)*(?:#{1,6}(?:[ \t]+|$))?/)?.[0] ?? "";
    // Only a quote or heading marker counts; bare indentation stays.
    if (prefix.trim()) changes.push({ from: line.from, to: line.from + prefix.length });
  }
  return changes;
}

/** Makes the selected lines paragraphs and returns focus to the editor. */
export function clearBlockStyle(view: EditorView) {
  const changes = paragraphChanges(view.state);
  if (changes.length > 0) {
    const changeSet = view.state.changes(changes);
    view.dispatch({
      changes: changeSet,
      selection: view.state.selection.map(changeSet, 1),
      scrollIntoView: true,
    });
  }
  view.focus();
}

const isHeading = (style: TextStyle) => style.startsWith("heading");

/**
 * The formats to apply, in order, to give the caret's lines `target`. The
 * styles are exclusive, so a line first becomes a paragraph, then takes the
 * new prefix; picking the style a single line already has changes nothing.
 * (`toggleLinePrefix` alone toggles, and stacks a heading onto a quote.)
 */
export function textStyleSteps(
  current: TextStyle,
  target: TextMenuStyle,
  multiLine: boolean,
): MarkdownFormat[] {
  if (target === "paragraph") return ["paragraph"];
  if (!multiLine && current === target) return [];
  // Heading to heading: `toggleLinePrefix` swaps the marker in one step.
  if (!multiLine && isHeading(current) && isHeading(target)) return [target];
  if (!multiLine && current === "paragraph") return [target];
  return ["paragraph", target];
}

/**
 * The formats to apply, in order, for a List menu choice. Picking the list
 * the caret is in removes it, as the old buttons toggled. A task becomes a
 * bullet by losing its checkbox first: `toggleLinePrefix` would read its
 * `- ` as a bullet already there and strip it.
 */
export function listStyleSteps(current: ListStyle | null, target: ListStyle): MarkdownFormat[] {
  if (current === "taskList" && target === "bulletList") return ["taskList", "bulletList"];
  return [target];
}

/**
 * An extension toolbar item's label inside the Insert menu: a leading
 * "Insert" is implied by the menu ("Insert calendar" reads "Calendar").
 */
export function insertMenuLabel(label: string): string {
  const stripped = label.replace(/^insert\s+/i, "").trim();
  if (!stripped) return label;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export const textStyleLabels: Record<TextStyle, string> = {
  paragraph: "Paragraph",
  heading1: "Heading 1",
  heading2: "Heading 2",
  heading3: "Heading 3",
  heading4: "Heading 4",
  heading5: "Heading 5",
  heading6: "Heading 6",
  blockquote: "Quote",
};

export const listStyleLabels: Record<ListStyle, string> = {
  bulletList: "Bullet list",
  orderedList: "Numbered list",
  taskList: "Task list",
};
