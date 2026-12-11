/**
 * Plain-text list editing (docs/reference/editor.md, "Lists"): the pure parts
 * behind the editor's task shorthand, the task shortcut, Tab/Shift-Tab on list
 * items and inserting a block into a list item. Everything here works on line
 * strings, so it is unit-tested without an editor; `components/markdown/
 * live-lists.ts` is the CodeMirror side.
 *
 * Only plain CommonMark/GFM syntax is ever produced: `- [ ] `, `1. [ ] `, and
 * leading whitespace.
 */

export type ListItemLine = {
  /** The leading whitespace, as written. */
  indentText: string;
  /** Its width in columns (tab stops every 4). */
  indent: number;
  /** `-`, `*`, `+`, or the number with its delimiter (`3.`, `3)`). */
  marker: string;
  ordered: boolean;
  /** For an ordered item, its number. */
  number: number | null;
  /** For an ordered item, `.` or `)`. */
  delimiter: "." | ")" | null;
  /** Offsets within the line. */
  markerFrom: number;
  markerTo: number;
  /** Where the item's text starts (after the marker and its spaces). */
  contentFrom: number;
  /** The column the item's content (and its children) line up with. */
  contentColumn: number;
  task: { status: string; from: number; to: number } | null;
};

/** A change within one line: offsets in that line's text. */
export type LineEdit = { line: number; from: number; to: number; insert: string };

const itemPattern = /^([ \t]*)([-*+]|(\d{1,9})([.)]))(?=[ \t]|$)([ \t]*)/;
const thematicBreakPattern = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const taskBoxPattern = /^\[([ xX/-])\](?=[ \t]|$)/;

/** Width in columns of leading whitespace, with tab stops every 4 columns. */
export function whitespaceColumns(text: string) {
  let column = 0;

  for (const character of text) {
    if (character === "\t") column += 4 - (column % 4);
    else if (character === " ") column += 1;
    else break;
  }

  return column;
}

export function leadingWhitespace(text: string) {
  return /^[ \t]*/.exec(text)?.[0] ?? "";
}

export function isBlankLine(text: string) {
  return text.trim() === "";
}

/** The list item a line starts, or null (thematic breaks are not items). */
export function parseListItemLine(text: string): ListItemLine | null {
  const match = itemPattern.exec(text);

  if (!match || thematicBreakPattern.test(text)) {
    return null;
  }

  const indentText = match[1];
  const indent = whitespaceColumns(indentText);
  const markerFrom = indentText.length;
  const markerTo = markerFrom + match[2].length;
  const spaces = match[5];
  const ordered = match[3] !== undefined;
  const atEnd = markerTo + spaces.length >= text.length;
  // CommonMark: five or more spaces after the marker start indented code, and
  // the content column is then one past the marker.
  const spaceColumns = spaces.length === 0 || atEnd || whitespaceColumns(spaces) > 4 ? 1 : whitespaceColumns(spaces);
  const contentFrom = atEnd ? text.length : whitespaceColumns(spaces) > 4 ? markerTo + 1 : markerTo + spaces.length;
  const contentColumn = indent + match[2].length + spaceColumns;
  const box = atEnd ? null : taskBoxPattern.exec(text.slice(contentFrom));

  return {
    indentText,
    indent,
    marker: match[2],
    ordered,
    number: ordered ? Number(match[3]) : null,
    delimiter: ordered ? (match[4] as "." | ")") : null,
    markerFrom,
    markerTo,
    contentFrom,
    contentColumn,
    task: box ? { status: box[1], from: contentFrom, to: contentFrom + box[0].length } : null,
  };
}

// ---------------------------------------------------------------------------
// Task shorthand and the task shortcut
// ---------------------------------------------------------------------------

const shorthandPattern = /^([ \t]*)(?:([-*+]|\d{1,9}[.)])[ \t]+)?\[ ?\] $/;

/**
 * Typing `[] ` or `[ ] ` at the start of a line (after any indentation) or
 * right after a list marker makes the line a task. `lineText` is the line as it
 * is once the space has been typed and `caret` the offset just after that
 * space. Returns the replacement for `[0, caret)`, or null when the typing is
 * not the shorthand (or the line is already a well-formed task).
 */
export function taskShorthandReplacement(lineText: string, caret: number) {
  const before = lineText.slice(0, caret);
  const match = shorthandPattern.exec(before);

  if (!match) {
    return null;
  }

  const insert = `${match[1]}${match[2] ?? "-"} [ ] `;

  return insert === before ? null : { from: 0, to: caret, insert };
}

/**
 * The task shortcut on a line that is not a task yet: a list item gains a box
 * (`- a` → `- [ ] a`, `1. a` → `1. [ ] a`), a heading or paragraph becomes a
 * task item, and a quote keeps its `>` prefix. Null for a task line, which the
 * caller toggles instead.
 */
export function taskConversionEdit(lineText: string): { from: number; to: number; insert: string } | null {
  const quote = /^(?:[ \t]*>[ \t]?)*/.exec(lineText)?.[0] ?? "";
  const body = lineText.slice(quote.length);
  const item = parseListItemLine(body);

  if (item) {
    if (item.task) return null;
    const at = quote.length + item.markerTo;
    // Normalize the marker's spacing to one space: `-   a` → `- [ ] a`.
    return { from: at, to: quote.length + item.contentFrom, insert: " [ ] " };
  }

  const indent = leadingWhitespace(body);
  const heading = /^#{1,6}(?:[ \t]+|$)/.exec(body.slice(indent.length));
  const from = quote.length + indent.length;

  return { from, to: from + (heading?.[0].length ?? 0), insert: "- [ ] " };
}

/**
 * Backspace just after an item's task box (`- [ ] |`, `1. [x] |text`) steps
 * back to a plain item (`- |`). Returns the change for `[0, caret)`, or null.
 */
export function taskBoxRemoval(lineText: string, caret: number) {
  const quote = /^(?:[ \t]*>[ \t]?)*/.exec(lineText)?.[0] ?? "";
  const item = parseListItemLine(lineText.slice(quote.length));

  if (!item?.task) {
    return null;
  }

  const boxEnd = quote.length + item.task.to;
  const spaces = /^[ \t]*/.exec(lineText.slice(boxEnd))?.[0] ?? "";

  if (caret !== boxEnd + spaces.length || (spaces.length === 0 && caret !== lineText.length)) {
    return null;
  }

  return { from: quote.length + item.task.from, to: caret, insert: "" };
}

// ---------------------------------------------------------------------------
// Indentation of list items (Tab / Shift-Tab)
// ---------------------------------------------------------------------------

/**
 * Whether the non-blank line `index` belongs to the item above it even though
 * it is not indented: a paragraph line directly under a non-blank line (a lazy
 * continuation).
 */
function isLazyContinuation(lines: readonly string[], index: number) {
  return index > 0 && !isBlankLine(lines[index - 1]) && !parseListItemLine(lines[index]);
}

/**
 * The last line of an item's subtree: its continuation lines and nested items,
 * up to (not including) the first non-blank line indented no deeper than the
 * item itself. Trailing blank lines are left out.
 */
export function listItemSubtreeEnd(lines: readonly string[], index: number) {
  const item = parseListItemLine(lines[index]);

  if (!item) {
    return index;
  }

  let end = index;

  for (let next = index + 1; next < lines.length; next += 1) {
    const text = lines[next];

    if (isBlankLine(text)) continue;

    const indent = whitespaceColumns(text);
    const nested = indent > item.indent;
    const lazy = !nested && isLazyContinuation(lines, next) && next === end + 1;

    if (!nested && !lazy) break;
    end = next;
  }

  return end;
}

type ItemAt = { index: number; item: ListItemLine };

/**
 * Walks up from the line above `index` through the list, past deeper
 * subtrees, to the nearest item indented no deeper than `indent`. Stops (null)
 * at a paragraph that is not part of the list.
 */
function previousItemAtOrAbove(lines: readonly string[], index: number, indent: number): ItemAt | null {
  for (let previous = index - 1; previous >= 0; previous -= 1) {
    const text = lines[previous];

    if (isBlankLine(text)) continue;

    const item = parseListItemLine(text);

    if (item) {
      if (item.indent <= indent) return { index: previous, item };
      continue;
    }

    // A paragraph inside some item's content: keep looking above it.
    if (whitespaceColumns(text) > indent || isLazyContinuation(lines, previous)) continue;

    return null;
  }

  return null;
}

/** The item `index` is nested in, if any. */
export function parentListItem(lines: readonly string[], index: number): ItemAt | null {
  const item = parseListItemLine(lines[index]);
  if (!item || item.indent === 0) return null;

  let at = previousItemAtOrAbove(lines, index, item.indent);

  while (at) {
    if (at.item.contentColumn <= item.indent && at.item.indent < item.indent) return at;
    if (at.item.indent < item.indent) return null;
    at = previousItemAtOrAbove(lines, at.index, item.indent);
  }

  return null;
}

/** The item just before `index` at the same level, if any. */
export function previousSiblingItem(lines: readonly string[], index: number): ItemAt | null {
  const item = parseListItemLine(lines[index]);
  if (!item) return null;

  const at = previousItemAtOrAbove(lines, index, item.indent);

  // The nearest item at or above this depth is the parent, not a sibling, when
  // this item already sits in its content.
  if (!at || (at.item.contentColumn <= item.indent && at.item.indent < item.indent)) {
    return null;
  }

  return at;
}

/**
 * The indent unit a list already uses: a tab when its nested items are
 * indented with tabs, otherwise the most common step between a bullet and its
 * children (2 when there is nothing to go by).
 */
export function detectListIndentUnit(lines: readonly string[], index: number): string {
  const from = Math.max(0, index - 200);
  const to = Math.min(lines.length, index + 200);
  const steps = new Map<number, number>();
  const orderedSteps = new Map<number, number>();
  let tabs = 0;
  let spaces = 0;
  const stack: ListItemLine[] = [];

  for (let line = from; line < to; line += 1) {
    const text = lines[line];
    if (isBlankLine(text)) continue;
    const item = parseListItemLine(text);

    if (!item) {
      if (whitespaceColumns(text) === 0 && !isLazyContinuation(lines, line)) stack.length = 0;
      continue;
    }

    while (stack.length && stack[stack.length - 1].indent >= item.indent) stack.pop();
    const parent = stack[stack.length - 1];

    if (parent && item.indent >= parent.contentColumn) {
      const step = item.indent - parent.indent;
      const target = parent.ordered ? orderedSteps : steps;
      target.set(step, (target.get(step) ?? 0) + 1);
      if (item.indentText.includes("\t")) tabs += 1;
      else spaces += 1;
    }

    stack.push(item);
  }

  if (tabs > spaces) return "\t";

  const counts = steps.size ? steps : orderedSteps;
  let best = 0;
  let bestCount = 0;

  for (const [step, count] of [...counts].sort(([a], [b]) => a - b)) {
    if (count > bestCount) {
      best = step;
      bestCount = count;
    }
  }

  return best >= 1 && best <= 8 ? " ".repeat(best) : "  ";
}

/** The first line whose first non-blank, non-item-owned content `index` owns. */
function ownerItemIndex(lines: readonly string[], index: number): number | null {
  if (parseListItemLine(lines[index])) return index;
  if (isBlankLine(lines[index])) return null;

  const indent = whitespaceColumns(lines[index]);

  for (let previous = index - 1; previous >= 0; previous -= 1) {
    const text = lines[previous];
    if (isBlankLine(text)) continue;
    const item = parseListItemLine(text);
    if (item && (item.contentColumn <= indent || (isLazyContinuation(lines, index) && previous === index - 1))) {
      return listItemSubtreeEnd(lines, previous) >= index ? previous : null;
    }
    if (item) continue;
    if (whitespaceColumns(text) < indent && !isLazyContinuation(lines, previous)) return null;
  }

  return null;
}

/** Removes up to `columns` columns of leading whitespace. */
function outdentText(text: string, columns: number) {
  let column = 0;
  let cut = 0;

  while (cut < text.length && column < columns) {
    const character = text[cut];
    if (character === " ") column += 1;
    else if (character === "\t") column += 4 - (column % 4);
    else break;
    cut += 1;
  }

  // A tab that overshot leaves the remainder as spaces.
  return " ".repeat(Math.max(0, column - columns)) + text.slice(cut);
}

function withNumber(text: string, number: number) {
  const item = parseListItemLine(text);
  if (!item?.ordered || item.number === number) return text;
  return `${text.slice(0, item.markerFrom)}${number}${item.delimiter}${text.slice(item.markerTo)}`;
}

/** The items of the sibling group `index` belongs to, top to bottom. */
function siblingGroup(lines: readonly string[], index: number): number[] {
  const group = [index];
  let at = previousSiblingItem(lines, index);

  while (at) {
    group.unshift(at.index);
    at = previousSiblingItem(lines, at.index);
  }

  const item = parseListItemLine(lines[index]);
  if (!item) return group;

  for (let next = listItemSubtreeEnd(lines, index) + 1; next < lines.length; next += 1) {
    const text = lines[next];
    if (isBlankLine(text)) continue;
    const sibling = parseListItemLine(text);
    if (!sibling || sibling.indent >= item.contentColumn || previousSiblingItem(lines, next)?.index !== group[group.length - 1]) break;
    group.push(next);
    next = listItemSubtreeEnd(lines, next);
  }

  return group;
}

/**
 * Renumbers the ordered list `index` is in, in place. `start` overrides the
 * first number (a list that was just created starts at 1). A list numbered all
 * alike (`1.`, `1.`, `1.`) stays that way.
 */
function renumberGroup(lines: string[], index: number, start?: number) {
  const group = siblingGroup(lines, index);
  const items = group.map((line) => parseListItemLine(lines[line]));
  if (!items[0]?.ordered || items.some((item) => !item?.ordered)) return;

  const others = items.filter((_, position) => group[position] !== index).map((item) => item!.number);
  const alike = others.length >= 2 && others.every((number) => number === others[0]);
  const first = start ?? (group[0] === index && items.length > 1 ? items[1]!.number! - 1 : items[0].number!);

  group.forEach((line, position) => {
    lines[line] = withNumber(lines[line], alike && start === undefined ? others[0]! : Math.max(0, first) + position);
  });
}

/** Minimal per-line edits that turn `before` into `after` (same line count). */
function lineEdits(before: readonly string[], after: readonly string[]): LineEdit[] {
  const edits: LineEdit[] = [];

  before.forEach((text, line) => {
    const next = after[line];
    if (next === text) return;
    let start = 0;
    while (start < text.length && start < next.length && text[start] === next[start]) start += 1;
    let end = 0;
    while (end < text.length - start && end < next.length - start && text[text.length - 1 - end] === next[next.length - 1 - end]) end += 1;
    edits.push({ line, from: start, to: text.length - end, insert: next.slice(start, next.length - end) });
  });

  return edits;
}

/**
 * Tab (`direction` 1) or Shift-Tab (-1) on the list items in lines
 * `fromLine`..`toLine`: each item moves together with its children and
 * continuation lines. Tab nests the first selected item under the item before
 * it (by `unit`, or as deep as that item's content column needs); Shift-Tab
 * lifts it to its parent's level. Ordered lists the move touches are
 * renumbered.
 *
 * Returns null when the lines are not in a list (the caller falls back to
 * plain indentation), and an empty list of edits when the move is not possible
 * (the first item of a list cannot be nested; a top-level item cannot be
 * lifted), which the caller still treats as handled.
 */
export function planListIndent(
  lines: readonly string[],
  fromLine: number,
  toLine: number,
  direction: 1 | -1,
  unit = detectListIndentUnit(lines, fromLine),
): LineEdit[] | null {
  const selected: number[] = [];

  for (let line = fromLine; line <= toLine; line += 1) {
    if (parseListItemLine(lines[line])) selected.push(line);
  }

  if (!selected.length) {
    const owner = ownerItemIndex(lines, fromLine);
    if (owner === null) return null;
    selected.push(owner);
  }

  const top = selected[0];
  const topItem = parseListItemLine(lines[top])!;
  const moved = new Set<number>();

  for (const line of selected) {
    for (let at = line; at <= listItemSubtreeEnd(lines, line); at += 1) moved.add(at);
  }

  const subtreeEnd = Math.max(...moved);
  const after = [...lines];

  if (direction === 1) {
    const sibling = previousSiblingItem(lines, top);
    if (!sibling) return [];

    const unitColumns = unit === "\t" ? 4 : unit.length;
    const target = Math.max(topItem.indent + unitColumns, sibling.item.contentColumn);
    const delta = target - topItem.indent;
    const insert = unit === "\t" && delta === 4 ? "\t" : " ".repeat(delta);

    for (const line of moved) {
      if (!isBlankLine(lines[line])) after[line] = insert + lines[line];
    }

    // The moved item starts or joins the sibling's sublist; the items left
    // behind close up.
    const startsList = previousSiblingItem(after, top) === null;
    renumberGroup(after, top, startsList ? 1 : undefined);
    renumberGroup(after, sibling.index);
  } else {
    if (topItem.indent === 0) return [];

    const parent = parentListItem(lines, top);
    const delta = parent ? topItem.indent - parent.item.indent : topItem.indent;

    for (const line of moved) {
      if (!isBlankLine(lines[line])) after[line] = outdentText(lines[line], delta);
    }

    renumberGroup(after, top);
    // Siblings that followed it are now its children: a new list.
    const next = nextItemIndex(after, subtreeEnd);
    if (next !== null && parentListItem(after, next)?.index === top) renumberGroup(after, next, 1);
    // The parent's remaining children close up.
    if (parent) {
      const firstChild = nextItemIndex(after, parent.index);
      if (firstChild !== null && firstChild !== top && parentListItem(after, firstChild)?.index === parent.index) {
        renumberGroup(after, firstChild);
      }
    }
  }

  return lineEdits(lines, after);
}

function nextItemIndex(lines: readonly string[], index: number): number | null {
  for (let next = index + 1; next < lines.length; next += 1) {
    if (isBlankLine(lines[next])) continue;
    return parseListItemLine(lines[next]) ? next : null;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Blocks inside list items
// ---------------------------------------------------------------------------

/**
 * Indents a block (a code fence, an image line) so it continues a list item
 * whose content starts at `prefix`'s width: every line gets the prefix, blank
 * ones included, so a later line typed into a code fence's empty body stays in
 * the item. `cursorOffset` (an offset into `block`) is mapped to the result.
 */
export function indentBlockForListItem(block: string, prefix: string, cursorOffset: number | null) {
  const blockLines = block.split("\n");
  let mapped: number | null = null;
  let consumed = 0;
  let produced = 0;

  const text = blockLines
    .map((line, index) => {
      const next = prefix + line;
      if (cursorOffset !== null && mapped === null && cursorOffset <= consumed + line.length) {
        mapped = produced + prefix.length + (cursorOffset - consumed);
      }
      consumed += line.length + 1;
      produced += next.length + 1;
      return index === blockLines.length - 1 && line === "" ? "" : next;
    })
    .join("\n");

  return { text, cursorOffset: mapped };
}

// ---------------------------------------------------------------------------
// Switching list type (toolbar List menu, Mod-Shift-8 / Mod-Shift-7)
// ---------------------------------------------------------------------------

export type ListStyleTarget = "bullet" | "ordered" | "task";

/** The list type a line is, in the toolbar's terms: a numbered task is numbered. */
export function lineListType(text: string): ListStyleTarget | null {
  const item = parseListItemLine(text);
  if (!item) return null;
  if (item.ordered) return "ordered";
  return item.task ? "task" : "bullet";
}

/** The number for a new ordered item at `indent` on line `index`: one past its previous sibling's. */
function orderedNumberAt(lines: readonly string[], index: number, indent: number) {
  const before = previousItemAtOrAbove(lines, index, indent);
  return before && before.item.indent === indent && before.item.ordered && before.item.number !== null
    ? before.item.number + 1
    : 1;
}

/**
 * The edits that switch lines `first`..`last` to `target`, keeping every
 * line's indentation, so a nested item stays nested. When every non-blank line
 * already is `target` the list is removed instead (the marker, and a task's
 * box, go; the indentation stays). Blank lines in a range of several are left
 * alone. A numbered line gets one past its previous sibling at the same depth,
 * never its parent's number. Converting keeps a bullet's own marker (`*` stays
 * `*`) and drops a task's box; a numbered task becomes a plain item of the target.
 */
export function planListStyleToggle(
  lines: readonly string[],
  first: number,
  last: number,
  target: ListStyleTarget,
): LineEdit[] {
  const indices: number[] = [];

  for (let index = first; index <= last; index += 1) {
    if (first === last || !isBlankLine(lines[index])) indices.push(index);
  }

  const remove = indices.length > 0 && indices.every((index) => lineListType(lines[index]) === target);
  const working = lines.slice();
  const edits: LineEdit[] = [];

  for (const index of indices) {
    const text = working[index];
    const item = parseListItemLine(text);
    const indentText = item ? item.indentText : leadingWhitespace(text);
    const from = indentText.length;
    // The marker, its spaces and any task box: everything between the indent and the text.
    const to = item ? (item.task ? Math.min(text.length, item.task.to + (text[item.task.to] === " " ? 1 : 0)) : item.contentFrom) : from;

    let insert: string;

    if (remove) {
      insert = "";
    } else if (target === "ordered") {
      insert = `${orderedNumberAt(working, index, whitespaceColumns(indentText))}. `;
    } else {
      const bullet = item && !item.ordered ? item.marker : "-";
      insert = target === "task" ? `${bullet} [ ] ` : `${bullet} `;
    }

    if (text.slice(from, to) === insert) continue;

    edits.push({ line: index, from, to, insert });
    working[index] = text.slice(0, from) + insert + text.slice(to);
  }

  return edits;
}
