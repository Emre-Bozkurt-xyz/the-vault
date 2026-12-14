import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

/**
 * Where a line sits in the Markdown list structure, from the parser (so it
 * agrees with Read mode about what nests in what, whatever the indentation).
 */
export type LineListContext = {
  /** How many list items contain the line's first character. */
  levels: number;
  /** The innermost containing item. */
  item: SyntaxNode | null;
  /** The line starts that item (its marker is the line's first character). */
  startsItem: boolean;
  /** The line is inside a fenced or indented code block. */
  inCode: boolean;
  /** The line is inside a blockquote (callouts included). */
  inQuote: boolean;
};

const empty: LineListContext = { levels: 0, item: null, startsItem: false, inCode: false, inQuote: false };

export function lineListContext(state: EditorState, line: { from: number; text: string }): LineListContext {
  const indent = /^[ \t]*/.exec(line.text)?.[0].length ?? 0;

  if (indent === line.text.length) {
    return empty;
  }

  const at = line.from + indent;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(at, 1);
  let levels = 0;
  let item: SyntaxNode | null = null;
  let inCode = false;
  let inQuote = false;

  for (; node; node = node.parent) {
    if (node.name === "ListItem") {
      levels += 1;
      item ??= node;
    } else if (node.name === "FencedCode" || node.name === "CodeBlock") {
      inCode = true;
    } else if (node.name === "Blockquote") {
      inQuote = true;
    }
  }

  // A nested item indented past its parent's content column starts (as a
  // node) before its marker, so look for the marker itself.
  const mark = item?.getChild("ListMark");
  const startsItem = Boolean(mark && mark.from === at && !inCode);

  return { levels, item, startsItem, inCode, inQuote };
}

/** Whether the line starts a list item Live draws as one (not in a quote). */
export function startsListItem(state: EditorState, line: { from: number; text: string }): boolean {
  const context = lineListContext(state, line);
  return context.startsItem && !context.inQuote;
}
