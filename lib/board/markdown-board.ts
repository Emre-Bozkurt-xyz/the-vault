/**
 * A document with `view: board` in its frontmatter, read as a board: each
 * `## heading` is a column and each top-level task line under it (`- [ ]`,
 * `- [/]`, `- [x]`, `- [-]`) is a card. A card's indented lines are its notes
 * and subtasks; `:priority[…]` and `:due[…]` on its line are its fields,
 * `#words` in its text are its tags, and an indented line that is only an
 * image (`![[asset:…]]` or `![](https://…)`) is its cover.
 *
 * The Markdown stays the source of truth. Every operation here takes the text
 * and returns new text with only the lines it means to change rewritten, so
 * collaboration, history, search and the AI tools see an ordinary edit.
 * Lines the board doesn't show (a paragraph under a heading, the intro before
 * the first column) are kept where they are.
 */

export type CardStatus = "open" | "in_progress" | "done" | "cancelled";

export type BoardSubtask = { done: boolean; text: string };

export type BoardCover = { assetId: string } | { url: string };

export type BoardCard = {
  /** 0-based index of the card's task line. */
  line: number;
  /** One past its last line (the task line plus its indented lines). */
  end: number;
  status: CardStatus;
  /** The task text without its fields (tags included: it is what gets edited). */
  title: string;
  /** The title without its `#tags`, for the card face. */
  label: string;
  tags: string[];
  /** The card's cover image line (kept as written), and what it shows. */
  coverLine: string | null;
  cover: BoardCover | null;
  priority: string | null;
  due: string | null;
  notes: string[];
  subtasks: BoardSubtask[];
};

export type BoardColumn = {
  /** 0-based index of the `## heading` line. */
  line: number;
  heading: string;
  cards: BoardCard[];
  /** Lines in the column the board doesn't show (paragraphs, other lists). */
  otherLines: number;
  /** One past its last line: the next column's heading, or the end. */
  end: number;
};

export type Board = {
  columns: BoardColumn[];
  /** 0-based index of the first line after the frontmatter. */
  bodyStart: number;
};

const MARK_TO_STATUS: Record<string, CardStatus> = { " ": "open", "/": "in_progress", x: "done", X: "done", "-": "cancelled" };
const STATUS_TO_MARK: Record<CardStatus, string> = { open: " ", in_progress: "/", done: "x", cancelled: "-" };
const cardLinePattern = /^[-*+] \[([ xX/-])\] ?(.*)$/;
const subtaskPattern = /^\s+[-*+] \[([ xX/-])\] ?(.*)$/;
const columnPattern = /^## +(.*?)\s*#*\s*$/;
const tagPattern = /(^|\s)#(\p{L}[\p{L}\p{N}_/-]*)/gu;
const assetCoverPattern = /^!\[\[asset:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\|[^\]\n]*)?\]\](?:\{[^}\n]*\})?$/i;
const urlCoverPattern = /^!\[[^\]\n]*\]\((https?:\/\/[^)\s]+|\/(?!\/)[^)\s]*)(?:\s+"[^"\n]*")?\)$/i;
const fieldPattern = (key: string) => new RegExp(`\\s*:${key}\\[([^\\]]*)\\]`);

function lines(markdown: string): string[] {
  return markdown.replace(/\r\n?/g, "\n").split("\n");
}

function frontmatterEnd(all: string[]): number {
  if (all[0] !== "---") return 0;
  const close = all.indexOf("---", 1);
  return close > 0 ? close + 1 : 0;
}

/** Whether frontmatter asks for the board (`view: board`). */
export function isBoardDocument(markdown: string): boolean {
  const all = lines(markdown);
  const end = frontmatterEnd(all);
  return all.slice(1, Math.max(1, end - 1)).some((line) => /^view\s*:\s*["']?board["']?\s*$/i.test(line));
}

export function cardField(text: string, key: string): string | null {
  return text.match(fieldPattern(key))?.[1]?.trim() || null;
}

/** The card's title: its text with fields and inline directives' noise removed. */
function cardTitle(text: string): string {
  return text.replace(/\s*:(priority|due|repeat|done)\[[^\]]*\]/g, "").trim();
}

/** A card's `#tags`, in order, without duplicates. */
export function cardTags(text: string): string[] {
  return [...new Set([...text.matchAll(tagPattern)].map((match) => match[2]))];
}

function withoutTags(text: string): string {
  return text.replace(tagPattern, "$1").replace(/\s{2,}/g, " ").trim();
}

/** The cover an indented line shows, when the line is only an image. */
export function coverOf(line: string): BoardCover | null {
  const text = line.trim();
  const asset = text.match(assetCoverPattern);
  if (asset) return { assetId: asset[1].toLowerCase() };
  const url = text.match(urlCoverPattern);
  return url ? { url: url[1] } : null;
}

export function parseBoard(markdown: string): Board {
  const all = lines(markdown);
  const bodyStart = frontmatterEnd(all);
  const columns: BoardColumn[] = [];
  let column: BoardColumn | null = null;
  let inFence = false;

  for (let index = bodyStart; index < all.length; index += 1) {
    const line = all[index];
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) {
      if (column) column.otherLines += 1;
      continue;
    }
    const heading = line.match(columnPattern);
    if (heading) {
      if (column) column.end = index;
      column = { line: index, heading: heading[1], cards: [], otherLines: 0, end: all.length };
      columns.push(column);
      continue;
    }
    if (!column) continue;
    const card = line.match(cardLinePattern);
    if (!card) {
      if (line.trim() && !/^#{1,6}\s/.test(line)) column.otherLines += 1;
      continue;
    }
    let end = index + 1;
    while (end < all.length && /^\s+\S/.test(all[end])) end += 1;
    const notes: string[] = [];
    const subtasks: BoardSubtask[] = [];
    let coverLine: string | null = null;
    let cover: BoardCover | null = null;
    for (const child of all.slice(index + 1, end)) {
      const subtask = child.match(subtaskPattern);
      const image = coverLine === null ? coverOf(child) : null;
      if (subtask) subtasks.push({ done: MARK_TO_STATUS[subtask[1]] === "done", text: subtask[2].trim() });
      else if (image) {
        coverLine = child.trim();
        cover = image;
      } else notes.push(child.trim());
    }
    const title = cardTitle(card[2]);
    column.cards.push({
      line: index,
      end,
      status: MARK_TO_STATUS[card[1]] ?? "open",
      title,
      label: withoutTags(title),
      tags: cardTags(title),
      coverLine,
      cover,
      priority: cardField(card[2], "priority"),
      due: cardField(card[2], "due"),
      notes,
      subtasks,
    });
    index = end - 1;
  }

  return { columns, bodyStart };
}

/** Sets, replaces or (with null) removes a `:key[value]` field on a task line. */
export function setLineField(line: string, key: string, value: string | null): string {
  const pattern = fieldPattern(key);
  if (pattern.test(line)) return line.replace(pattern, value === null ? "" : ` :${key}[${value}]`);
  return value === null ? line : `${line.replace(/\s+$/, "")} :${key}[${value}]`;
}

function withLines(markdown: string, change: (all: string[]) => void): string {
  const all = lines(markdown);
  change(all);
  return all.join("\n");
}

function cardAt(markdown: string, line: number): BoardCard | null {
  for (const column of parseBoard(markdown).columns) {
    const card = column.cards.find((candidate) => candidate.line === line);
    if (card) return card;
  }
  return null;
}

export function setCardStatus(markdown: string, line: number, status: CardStatus): string {
  return withLines(markdown, (all) => {
    all[line] = all[line].replace(/^([-*+] )\[[ xX/-]\]/, `$1[${STATUS_TO_MARK[status]}]`);
  });
}

export function setCardField(markdown: string, line: number, key: "priority" | "due", value: string | null): string {
  return withLines(markdown, (all) => {
    all[line] = setLineField(all[line], key, value);
  });
}

/** Rewrites a card's title, keeping its fields. */
export function setCardTitle(markdown: string, line: number, title: string): string {
  return withLines(markdown, (all) => {
    const match = all[line].match(/^([-*+] \[[ xX/-]\] ?)(.*)$/);
    if (!match) return;
    const fields = match[2].match(/\s*:(priority|due|repeat|done)\[[^\]]*\]/g)?.join("") ?? "";
    all[line] = `${match[1]}${title.trim()}${fields}`;
  });
}

/** Replaces a card's indented lines with `notes` and `subtasks`; its cover stays, first. */
export function setCardDetails(markdown: string, line: number, notes: string[], subtasks: BoardSubtask[]): string {
  const card = cardAt(markdown, line);
  if (!card) return markdown;
  return withLines(markdown, (all) => {
    const children = [
      ...(card.coverLine ? [`  ${card.coverLine}`] : []),
      ...notes.filter((note) => note.trim()).map((note) => `  ${note.trim()}`),
      ...subtasks.map((subtask) => `  - [${subtask.done ? "x" : " "}] ${subtask.text.trim()}`),
    ];
    all.splice(card.line + 1, card.end - card.line - 1, ...children);
  });
}

export function deleteCard(markdown: string, line: number): string {
  const card = cardAt(markdown, line);
  if (!card) return markdown;
  return withLines(markdown, (all) => {
    all.splice(card.line, card.end - card.line);
  });
}

/** Where a new card goes in a column: after its last card, else right under the heading. */
function insertionLine(all: string[], column: BoardColumn): number {
  const last = column.cards[column.cards.length - 1];
  return last ? last.end : column.line + 1;
}

/**
 * Adds a card from a whole task line, fields included (the board's quick add
 * builds it with `parseCapture`), after the column's last card.
 */
export function addCardLine(markdown: string, columnLine: number, line: string): string {
  const column = parseBoard(markdown).columns.find((candidate) => candidate.line === columnLine);
  if (!column || !cardLinePattern.test(line.trim())) return markdown;
  return withLines(markdown, (all) => {
    all.splice(insertionLine(all, column), 0, line.trim());
  });
}

/** A card's text from its words and tags (tags after the words). */
function composeTitle(label: string, tags: readonly string[]): string {
  return [label.trim(), ...tags.map((tag) => `#${tag}`)].filter(Boolean).join(" ");
}

/** Rewrites a card's words, keeping its tags and fields (the card sheet's title). */
export function setCardLabel(markdown: string, line: number, label: string): string {
  const card = cardAt(markdown, line);
  if (!card || !label.trim() || label.trim() === card.label) return markdown;
  return setCardTitle(markdown, line, composeTitle(label, card.tags));
}

/** Rewrites a card's tags, keeping its words and fields. */
export function setCardTags(markdown: string, line: number, tags: readonly string[]): string {
  const card = cardAt(markdown, line);
  if (!card) return markdown;
  const clean = [...new Set(tags.map((tag) => tag.replace(/^#/, "").trim()).filter((tag) => /^\p{L}[\p{L}\p{N}_/-]*$/u.test(tag)))];
  if (clean.join(" ") === card.tags.join(" ")) return markdown;
  return setCardTitle(markdown, line, composeTitle(card.label, clean));
}

export function addCard(markdown: string, columnLine: number, title: string): string {
  const column = parseBoard(markdown).columns.find((candidate) => candidate.line === columnLine);
  if (!column || !title.trim()) return markdown;
  return withLines(markdown, (all) => {
    all.splice(insertionLine(all, column), 0, `- [ ] ${title.trim()}`);
  });
}

/** Adds `## name` at the end of the document. */
export function addColumn(markdown: string, name: string): string {
  if (!name.trim()) return markdown;
  const trimmed = markdown.replace(/\s+$/, "");
  return `${trimmed}${trimmed ? "\n\n" : ""}## ${name.trim()}\n`;
}

export function renameColumn(markdown: string, columnLine: number, name: string): string {
  if (!name.trim()) return markdown;
  return withLines(markdown, (all) => {
    if (columnPattern.test(all[columnLine])) all[columnLine] = `## ${name.trim()}`;
  });
}

/**
 * Moves a card (its whole block) into `toColumnLine` at position `toIndex`
 * among that column's cards (as they are before the move).
 */
export function moveCard(markdown: string, line: number, toColumnLine: number, toIndex: number): string {
  const board = parseBoard(markdown);
  const card = board.columns.flatMap((column) => column.cards).find((candidate) => candidate.line === line);
  const target = board.columns.find((column) => column.line === toColumnLine);
  if (!card || !target) return markdown;

  const others = target.cards.filter((candidate) => candidate.line !== line);
  const clamped = Math.max(0, Math.min(toIndex, others.length));
  // Insert before the card now at `clamped`, else after the column's last card / heading.
  const before = others[clamped];
  const after = others[others.length - 1];
  const anchor = before ? before.line : after ? after.end : target.line + 1;
  // Inserting right before or right after itself: already there.
  if (anchor === card.line || anchor === card.end) return markdown;

  return withLines(markdown, (all) => {
    const block = all.slice(card.line, card.end);
    const insertAt = anchor > card.line ? anchor - block.length : anchor;
    all.splice(card.line, block.length);
    all.splice(insertAt, 0, ...block);
  });
}

/** A card's lines as written (its task line and indented lines). */
export function cardMarkdown(markdown: string, line: number): string {
  const card = cardAt(markdown, line);
  return card ? lines(markdown).slice(card.line, card.end).join("\n") : "";
}

/** Copies a card (its whole block) right below itself. */
export function duplicateCard(markdown: string, line: number): string {
  const card = cardAt(markdown, line);
  if (!card) return markdown;
  return withLines(markdown, (all) => {
    all.splice(card.end, 0, ...all.slice(card.line, card.end));
  });
}

/** A column's lines without the blank lines that trail it. */
function columnBlock(all: string[], column: BoardColumn): string[] {
  let end = column.end;
  while (end > column.line + 1 && !all[end - 1].trim()) end -= 1;
  return all.slice(column.line, end);
}

/**
 * Swaps a column (its heading and everything under it) with its neighbour
 * (`-1` left, `1` right). Blank lines between the two are kept between them.
 */
export function moveColumn(markdown: string, columnLine: number, direction: -1 | 1): string {
  const { columns } = parseBoard(markdown);
  const index = columns.findIndex((column) => column.line === columnLine);
  const other = columns[index + direction];
  if (index === -1 || !other) return markdown;
  const [first, second] = direction === 1 ? [columns[index], other] : [other, columns[index]];
  return withLines(markdown, (all) => {
    const a = columnBlock(all, first);
    const b = columnBlock(all, second);
    const gap = all.slice(first.line + a.length, second.line);
    const tail = all.slice(second.line + b.length, second.end);
    all.splice(first.line, second.end - first.line, ...b, ...gap, ...a, ...tail);
  });
}

/** Removes a column: its heading, its cards and anything else written under it. */
export function deleteColumn(markdown: string, columnLine: number): string {
  const column = parseBoard(markdown).columns.find((candidate) => candidate.line === columnLine);
  if (!column) return markdown;
  return withLines(markdown, (all) => {
    all.splice(column.line, column.end - column.line);
    // Don't leave two blank lines where the column was.
    while (column.line > 0 && column.line < all.length && !all[column.line].trim() && !all[column.line - 1].trim()) {
      all.splice(column.line, 1);
    }
    while (all.length > 1 && !all[all.length - 1].trim() && !all[all.length - 2].trim()) all.pop();
  });
}

export type CardSort = "priority" | "due" | "status";

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<CardStatus, number> = { in_progress: 0, open: 1, done: 2, cancelled: 3 };

function compareCards(by: CardSort) {
  return (a: BoardCard, b: BoardCard) => {
    if (by === "priority") return (PRIORITY_RANK[a.priority ?? ""] ?? 3) - (PRIORITY_RANK[b.priority ?? ""] ?? 3);
    if (by === "status") return STATUS_RANK[a.status] - STATUS_RANK[b.status];
    // Undated last.
    if (a.due === b.due) return 0;
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due < b.due ? -1 : 1;
  };
}

/**
 * Reorders a column's cards (stable: ties keep their order). Each card moves
 * with its lines into the slot of the card it replaces, so whatever else is
 * written between cards stays where it was.
 */
export function sortColumn(markdown: string, columnLine: number, by: CardSort): string {
  const column = parseBoard(markdown).columns.find((candidate) => candidate.line === columnLine);
  if (!column || column.cards.length < 2) return markdown;
  const sorted = [...column.cards].sort(compareCards(by));
  return withLines(markdown, (all) => {
    const blocks = sorted.map((card) => all.slice(card.line, card.end));
    const region: string[] = [];
    let next = 0;
    for (let index = column.line; index < column.end; ) {
      const card = column.cards.find((candidate) => candidate.line === index);
      if (card) {
        region.push(...blocks[next]);
        next += 1;
        index = card.end;
      } else {
        region.push(all[index]);
        index += 1;
      }
    }
    all.splice(column.line, column.end - column.line, ...region);
  });
}

/** Sets every card in a column to `status`. */
export function setColumnStatus(markdown: string, columnLine: number, status: CardStatus): string {
  const column = parseBoard(markdown).columns.find((candidate) => candidate.line === columnLine);
  if (!column) return markdown;
  return column.cards.reduce((current, card) => setCardStatus(current, card.line, status), markdown);
}

/** The smallest single replacement turning `before` into `after`, for an editor transaction. */
export function minimalChange(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  return { from: start, to: endBefore, insert: after.slice(start, endAfter) };
}

// ── Filtering ───────────────────────────────────────────────────────────────

export type CardFilter = {
  /** Plain words: each must appear in the card's words, notes or subtasks. */
  words: string[];
  tags: string[];
  priorities: string[];
  due: Array<"overdue" | "today" | "week" | "none">;
  statuses: CardStatus[];
};

const filterPriorities: Record<string, string> = {
  "!high": "high", "!h": "high", "!medium": "medium", "!med": "medium", "!m": "medium", "!low": "low", "!l": "low", "!none": "none",
};
const filterStatuses: Record<string, CardStatus> = {
  "is:open": "open", "is:todo": "open", "is:doing": "in_progress", "is:started": "in_progress",
  "is:done": "done", "is:cancelled": "cancelled",
};
const filterDue: Record<string, CardFilter["due"][number]> = {
  "@overdue": "overdue", "@late": "overdue", "@today": "today", "@week": "week", "@none": "none",
};

/**
 * The board's filter: plain words, `#tag`, `!high`/`!medium`/`!low`/`!none`,
 * `@overdue`/`@today`/`@week`/`@none` and `is:open`/`is:doing`/`is:done`.
 * Kinds combine with AND; several of one kind (two tags) with OR.
 */
export function parseCardFilter(query: string): CardFilter {
  const filter: CardFilter = { words: [], tags: [], priorities: [], due: [], statuses: [] };
  for (const raw of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (filterPriorities[raw]) filter.priorities.push(filterPriorities[raw]);
    else if (filterStatuses[raw]) filter.statuses.push(filterStatuses[raw]);
    else if (filterDue[raw]) filter.due.push(filterDue[raw]);
    else if (raw.length > 1 && raw.startsWith("#")) filter.tags.push(raw.slice(1));
    else filter.words.push(raw);
  }
  return filter;
}

export function isEmptyFilter(filter: CardFilter): boolean {
  return !filter.words.length && !filter.tags.length && !filter.priorities.length && !filter.due.length && !filter.statuses.length;
}

/** Whether a card passes the filter, against `today` (a day key) for dates. */
export function cardMatchesFilter(card: BoardCard, filter: CardFilter, today: string): boolean {
  if (filter.tags.length && !card.tags.some((tag) => filter.tags.includes(tag.toLowerCase()))) return false;
  if (filter.priorities.length && !filter.priorities.includes(card.priority ?? "none")) return false;
  if (filter.statuses.length && !filter.statuses.includes(card.status)) return false;
  if (filter.due.length) {
    const open = card.status !== "done" && card.status !== "cancelled";
    const day = card.due?.slice(0, 10) ?? null;
    const inWeek = (() => {
      if (!day) return false;
      const [y, m, d] = today.split("-").map(Number);
      const limit = new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
      return day >= today && day <= limit;
    })();
    const passes = filter.due.some((kind) =>
      kind === "none" ? !day : kind === "overdue" ? Boolean(day && open && day < today) : kind === "today" ? day === today : inWeek,
    );
    if (!passes) return false;
  }
  if (filter.words.length) {
    const haystack = [card.label, ...card.notes, ...card.subtasks.map((subtask) => subtask.text)].join(" ").toLowerCase();
    if (!filter.words.every((word) => haystack.includes(word))) return false;
  }
  return true;
}
