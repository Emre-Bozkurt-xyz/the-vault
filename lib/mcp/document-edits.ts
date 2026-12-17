import type * as Y from "yjs";

import { slugify } from "@/lib/slug";

export type AnchoredEdit = { oldString: string; newString: string };

function truncate(value: string, length = 60): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length > length ? `${collapsed.slice(0, length)}…` : collapsed;
}

const SHOWN_TEXT_CHARS = 400;

/** `text` with the differences an agent typically introduces removed, and where each kept character was. */
function loosen(text: string): { loose: string; at: number[] } {
  let loose = "";
  const at: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (/\s/.test(character)) continue;
    loose += /[\u2018\u2019]/.test(character)
      ? "'"
      : /[\u201c\u201d]/.test(character)
        ? '"'
        : /[\u2013\u2014]/.test(character)
          ? "-"
          : character.toLowerCase();
    at.push(index);
  }
  return { loose, at };
}

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/**
 * What to say when an anchor is not in the text. Most misses differ only in
 * spacing, quotes, dashes or case, so show the text that is really there: the
 * agent can retry at once instead of reading the document again.
 */
function anchorNotFound(text: string, anchor: string): Error {
  const wanted = loosen(anchor).loose;
  if (wanted.length >= 4) {
    const { loose, at } = loosen(text);
    const found = loose.indexOf(wanted);
    if (found !== -1 && loose.indexOf(wanted, found + 1) === -1) {
      const start = at[found]!;
      const actual = text.slice(start, at[found + wanted.length - 1]! + 1);
      if (actual.length <= SHOWN_TEXT_CHARS) {
        return new Error(
          `Anchor not found exactly. Line ${lineAt(text, start)} has this instead; use it as written:\n${actual}`,
        );
      }
      return new Error(
        `Anchor not found exactly, but line ${lineAt(text, start)} on differs only in spacing, quotes or case. Read it from there and use it as written.`,
      );
    }
  }
  return new Error(`Anchor not found: the text may have changed, so read that part again. Looked for: "${truncate(anchor)}"`);
}

function anchorAmbiguous(text: string, anchor: string): Error {
  const lines: number[] = [];
  for (let index = text.indexOf(anchor); index !== -1 && lines.length < 6; index = text.indexOf(anchor, index + 1)) {
    lines.push(lineAt(text, index));
  }
  const shown = lines.slice(0, 5).join(", ");
  return new Error(
    `Anchor is ambiguous: it is on lines ${shown}${lines.length > 5 ? " and more" : ""}. Include more of the text around the one you mean. Looked for: "${truncate(anchor)}"`,
  );
}

type ResolvedEdit = { index: number; length: number; newString: string };

/**
 * Finds where each anchored edit applies in `text`, in offset order. Each
 * `oldString` must appear exactly once (the staleness guard: 0 matches →
 * re-read, >1 → ambiguous), and edits must not overlap.
 */
function resolveAnchoredEdits(text: string, edits: AnchoredEdit[]): ResolvedEdit[] {
  const resolved = edits.map((edit) => {
    if (edit.oldString.length === 0) {
      throw new Error("old_string must not be empty.");
    }

    const index = text.indexOf(edit.oldString);

    if (index === -1) {
      throw anchorNotFound(text, edit.oldString);
    }

    if (text.indexOf(edit.oldString, index + 1) !== -1) {
      throw anchorAmbiguous(text, edit.oldString);
    }

    return { index, length: edit.oldString.length, newString: edit.newString };
  });

  const ordered = [...resolved].sort((a, b) => a.index - b.index);

  for (let i = 1; i < ordered.length; i += 1) {
    const previous = ordered[i - 1]!;
    const current = ordered[i]!;

    if (current.index < previous.index + previous.length) {
      throw new Error("Edits overlap; apply them in separate calls.");
    }
  }

  return ordered;
}

/**
 * Applies anchored search/replace edits to a Y.Text (rules in
 * {@link resolveAnchoredEdits}). Applied from the highest offset down so
 * earlier offsets stay valid; the caller is expected to wrap this in a single
 * `ydoc.transact`.
 */
export function applyAnchoredEdits(ytext: Y.Text, edits: AnchoredEdit[]): number {
  const ordered = resolveAnchoredEdits(ytext.toString(), edits);

  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const op = ordered[i]!;
    ytext.delete(op.index, op.length);
    ytext.insert(op.index, op.newString);
  }

  return ordered.length;
}

/** The same anchored edits on a plain string (e.g. a CSS snippet's source). */
export function applyAnchoredEditsToString(text: string, edits: AnchoredEdit[]): string {
  let result = text;
  const ordered = resolveAnchoredEdits(text, edits);

  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const op = ordered[i]!;
    result = result.slice(0, op.index) + op.newString + result.slice(op.index + op.length);
  }

  return result;
}

/**
 * Replaces a Y.Text's contents with `newText` using the minimal delete+insert
 * (common prefix/suffix diff). Because only the differing region becomes a CRDT
 * op, an edit confined to one area (e.g. rewriting the frontmatter block at the
 * top) leaves the rest of the document — including concurrent body edits — intact
 * and conflict-free. Caller wraps this in a `ydoc.transact`.
 */
export function replaceYTextMinimal(ytext: Y.Text, newText: string): void {
  const oldText = ytext.toString();

  if (oldText === newText) {
    return;
  }

  let start = 0;
  const minLength = Math.min(oldText.length, newText.length);

  while (start < minLength && oldText[start] === newText[start]) {
    start += 1;
  }

  let endOld = oldText.length;
  let endNew = newText.length;

  while (
    endOld > start &&
    endNew > start &&
    oldText[endOld - 1] === newText[endNew - 1]
  ) {
    endOld -= 1;
    endNew -= 1;
  }

  const deleteLength = endOld - start;
  const insertText = newText.slice(start, endNew);

  if (deleteLength > 0) {
    ytext.delete(start, deleteLength);
  }

  if (insertText.length > 0) {
    ytext.insert(start, insertText);
  }
}

/**
 * Inserts a markdown block at `index`, ensuring a blank line of separation from
 * surrounding content on both sides so the block is parsed as its own
 * paragraph/heading/list (rather than being soft-wrapped into an adjacent
 * paragraph or glued to a following heading). The block's own leading/trailing
 * blank lines are normalized so spacing isn't doubled.
 */
export function insertBlockWithSpacing(
  ytext: Y.Text,
  index: number,
  rawBlock: string,
): void {
  const block = rawBlock.replace(/^\n+/, "").replace(/\n+$/, "");

  if (block.length === 0) {
    return;
  }

  const text = ytext.toString();
  const before = text.slice(0, index);
  const after = text.slice(index);

  const lead =
    before.length === 0 || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const trail =
    after.length === 0 || after.startsWith("\n\n")
      ? ""
      : after.startsWith("\n")
        ? "\n"
        : "\n\n";

  ytext.insert(index, `${lead}${block}${trail}`);
}

/** Appends a markdown block to the end of the document with blank-line spacing. */
export function appendMarkdown(ytext: Y.Text, markdown: string): void {
  insertBlockWithSpacing(ytext, ytext.length, markdown);
}

/**
 * Inserts a block immediately after the unique occurrence of `anchor` (with
 * blank-line spacing). Same uniqueness guard as anchored edits: throws a
 * recoverable error when the anchor is missing or matches more than once, so the
 * caller can re-read and retry.
 */
export function insertBlockAfterText(
  ytext: Y.Text,
  anchor: string,
  rawBlock: string,
): void {
  const text = ytext.toString();
  const index = text.indexOf(anchor);

  if (index === -1) {
    throw anchorNotFound(text, anchor);
  }

  if (text.indexOf(anchor, index + 1) !== -1) {
    throw anchorAmbiguous(text, anchor);
  }

  insertBlockWithSpacing(ytext, index + anchor.length, rawBlock);
}

export type HeadingInsertPosition = "section_start" | "section_end";

/**
 * Inserts markdown into the section owned by the heading matching `heading`
 * (by text or slug). `section_start` places it just after the heading line;
 * `section_end` places it at the end of the section (before the next same/higher
 * heading, or end of document). Returns false when no heading matches.
 */
export function insertAtHeading(
  ytext: Y.Text,
  heading: string,
  markdown: string,
  position: HeadingInsertPosition,
): boolean {
  const section = findHeadingSection(ytext.toString(), heading);

  if (!section) {
    return false;
  }

  const index =
    position === "section_start" ? section.bodyStart : section.end;
  insertBlockWithSpacing(ytext, index, markdown);
  return true;
}

type HeadingSection = {
  /** Char offset of the heading line start. */
  headingStart: number;
  /** Char offset just after the heading line's trailing newline. */
  bodyStart: number;
  /** Char offset where the section ends (next same/higher heading or EOF). */
  end: number;
};

/**
 * Locates the section for a heading, fence-aware so `#` inside a code block is
 * never treated as a heading. Offsets are character indices into `text`.
 */
function findHeadingSection(text: string, target: string): HeadingSection | null {
  const lines = text.split("\n");
  const normalized = target.trim().toLowerCase();
  const targetSlug = slugify(target);

  let offset = 0;
  let inFence = false;
  let headingStart = -1;
  let bodyStart = -1;
  let headingLevel = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const lineStart = offset;
    // +1 for the "\n" that split() removed (every line except possibly the last
    // is followed by one; using lineLength+1 consistently is fine for offsets
    // within the joined string because we reconstruct from the same split).
    offset += line.length + 1;

    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }

    if (inFence) {
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);

    if (!heading) {
      continue;
    }

    const level = heading[1]!.length;
    const headingText = heading[2]!.trim();

    if (headingStart === -1) {
      if (
        headingText.toLowerCase() === normalized ||
        slugify(headingText) === targetSlug
      ) {
        headingStart = lineStart;
        bodyStart = Math.min(lineStart + line.length + 1, text.length);
        headingLevel = level;
      }
      continue;
    }

    if (level <= headingLevel) {
      return { headingStart, bodyStart, end: lineStart };
    }
  }

  if (headingStart === -1) {
    return null;
  }

  return { headingStart, bodyStart, end: text.length };
}
