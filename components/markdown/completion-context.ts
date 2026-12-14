import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Text } from "@codemirror/state";

/**
 * Position tests shared by the editor's in-document completion sources.
 *
 * The `/` menu, the `:::` menu, and the `:calc` operand menu all have to answer
 * the same two questions before they open — "is this inside code?" and "is this
 * inside the Properties block?" — and all three must answer them the *same* way.
 * A source that disagreed would pop a menu over text another source considers
 * inert, which is how a document that merely *shows* syntax ends up having that
 * syntax completed at the author.
 */

/**
 * True when `pos` sits inside code, where markdown syntax is displayed rather
 * than meant. `InlineCode` counts as much as the fenced kinds: `` `:calc[…]` ``
 * is exactly how the docs quote the syntax without evaluating it.
 */
export function isInsideCode(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state);
  let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
    pos,
    -1,
  );

  while (node) {
    if (
      node.name === "FencedCode" ||
      node.name === "CodeBlock" ||
      node.name === "InlineCode"
    ) {
      return true;
    }
    node = node.parent;
  }

  return false;
}

/**
 * Line number of the closing `---` of a leading YAML frontmatter block, or `0`
 * when the document does not open with one. Mirrors the editor's own
 * frontmatter scan so no menu opens inside the Properties block.
 */
export function getFrontmatterEndLine(doc: Text): number {
  if (doc.lines < 2 || doc.line(1).text.trim() !== "---") {
    return 0;
  }

  for (let lineNumber = 2; lineNumber <= doc.lines; lineNumber += 1) {
    if (doc.line(lineNumber).text.trim() === "---") {
      return lineNumber;
    }
  }

  return 0;
}

/**
 * Last line Live mode hides at the top of the document, or `0`: the frontmatter
 * block and, when text follows it, the blank line Vault writes after the closing
 * `---`. An empty body keeps its one line, to type on.
 */
export function getHiddenFrontmatterEndLine(doc: Text): number {
  const end = getFrontmatterEndLine(doc);

  if (!end) {
    return 0;
  }

  if (end + 1 < doc.lines && /^\s*$/.test(doc.line(end + 1).text)) {
    return end + 1;
  }

  return end;
}

/**
 * True when `pos` sits inside math: a `$$` display block (as Live mode finds
 * them: a line starting `$$` up to the next line ending `$$`) or `$…$` inline
 * math on its line (single dollars, not doubled or backslash-escaped, paired
 * left to right, as the editor's inline math preview pairs them).
 */
export function isInsideMath(state: EditorState, pos: number): boolean {
  const { doc } = state;
  const target = doc.lineAt(pos);

  for (let lineNumber = 1; lineNumber <= target.number; lineNumber += 1) {
    const line = doc.line(lineNumber);
    const trimmed = line.text.trim();
    if (!trimmed.startsWith("$$") || isInsideCode(state, line.from)) continue;
    let end = lineNumber;
    if (!(trimmed.length > 2 && trimmed.endsWith("$$"))) {
      end += 1;
      while (end <= doc.lines && !doc.line(end).text.trim().endsWith("$$")) end += 1;
    }
    // An unclosed block runs to the end: it is still being typed.
    if (target.number <= end) return true;
    lineNumber = end;
  }

  const offset = pos - target.from;
  const text = target.text;
  let open = -1;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "$" || text[index - 1] === "$" || text[index + 1] === "$") continue;
    let backslashes = 0;
    while (text[index - 1 - backslashes] === "\\") backslashes += 1;
    if (backslashes % 2 === 1) continue;
    if (open < 0) {
      open = index;
    } else {
      if (offset > open && offset <= index) return true;
      open = -1;
    }
  }
  return false;
}
