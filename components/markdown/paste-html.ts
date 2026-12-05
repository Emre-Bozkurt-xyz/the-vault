import { EditorSelection, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { htmlClipboardToMarkdown, type HtmlPaste } from "@/lib/markdown/html-to-markdown";

import { getFrontmatterEndLine, isInsideCode, isInsideMath } from "./completion-context";

/**
 * The paste handler's HTML half: a clipboard with `text/html` (a web page,
 * Google Docs, Word) pastes as the equivalent Markdown, in Live and Source
 * mode alike. The conversion itself is `lib/markdown/html-to-markdown.ts`;
 * this decides when to use it and inserts the result as one ordinary
 * `input.paste` transaction (so undo and collaboration treat it like any
 * paste).
 *
 * Vault's own copies never convert: CodeMirror and Live mode's block copy put
 * only `text/plain` on the clipboard.
 */

/** True where pasted text must stay exactly as typed: code, math, frontmatter. */
export function isPlainPasteContext(state: EditorState, pos: number): boolean {
  const frontmatterEnd = getFrontmatterEndLine(state.doc);
  if (frontmatterEnd && state.doc.lineAt(pos).number <= frontmatterEnd) return true;
  return isInsideCode(state, pos) || isInsideMath(state, pos);
}

/**
 * When Ctrl/Cmd+Shift+V was last pressed in each editor. Chromium and Firefox
 * already drop `text/html` from that paste; this makes it plain text in any
 * browser that doesn't.
 */
const plainPasteShortcuts = new WeakMap<EditorView, number>();

/** A `keydown` handler: never consumes the key. */
export function notePlainPasteShortcut(event: KeyboardEvent, view: EditorView): boolean {
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") {
    plainPasteShortcuts.set(view, Date.now());
  }
  return false;
}

/** The clipboard's HTML as Markdown for this editor, or null to paste its plain text. */
export function htmlPasteFor(view: EditorView, data: DataTransfer): HtmlPaste | null {
  if (view.state.readOnly) return null;
  const types = Array.from(data.types ?? []);
  if (!types.includes("text/html")) return null;
  const shortcut = plainPasteShortcuts.get(view);
  if (shortcut !== undefined) {
    plainPasteShortcuts.delete(view);
    if (Date.now() - shortcut < 1000) return null;
  }
  const { state } = view;
  if (state.selection.ranges.some((range) => isPlainPasteContext(state, range.from) || isPlainPasteContext(state, range.to))) {
    return null;
  }
  return htmlClipboardToMarkdown(data.getData("text/html"), types);
}

type Insertion = { from: number; to: number; insert: string; cursor: number };

/**
 * Where and what to insert for `paste` over `[from, to)`: inline as is, or,
 * for blocks, set apart from the text around it by blank lines (a heading
 * glued after `foo` on its line would not be a heading). An empty list item
 * or quote line the paste lands on is replaced rather than left behind.
 */
export function pasteInsertion(state: EditorState, from: number, to: number, paste: HtmlPaste): Insertion {
  if (!paste.block) {
    return { from, to, insert: paste.markdown, cursor: from + paste.markdown.length };
  }
  const before = state.doc.lineAt(from);
  const after = state.doc.lineAt(to);
  const textBefore = state.sliceDoc(before.from, from);
  const textAfter = state.sliceDoc(to, after.to);
  if (!textAfter.trim() && /^\s*(?:(?:[-*+]|\d{1,9}[.)])(?:\s+\[[ xX]\])?|>)\s*$/.test(textBefore)) {
    from = before.from;
  }

  let lead = "";
  if (state.sliceDoc(before.from, from).trim()) lead = "\n\n";
  else if (before.number > 1 && state.doc.line(before.number - 1).text.trim()) lead = "\n";
  let trail = "";
  if (textAfter.trim()) trail = "\n\n";
  else if (after.number < state.doc.lines && state.doc.line(after.number + 1).text.trim()) trail = "\n";

  const insert = `${lead}${paste.markdown}${trail}`;
  return { from, to, insert, cursor: from + lead.length + paste.markdown.length };
}

/** Replaces every selection range with the pasted Markdown, as one undoable paste. */
export function insertHtmlPaste(view: EditorView, paste: HtmlPaste) {
  const { state } = view;
  const transaction = state.changeByRange((range) => {
    const { from, to, insert, cursor } = pasteInsertion(state, range.from, range.to, paste);
    return {
      changes: { from, to, insert },
      range: EditorSelection.cursor(cursor),
    };
  });
  view.dispatch(transaction, { userEvent: "input.paste", scrollIntoView: true });
}
