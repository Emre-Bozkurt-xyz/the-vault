import { parseAssetEmbedSource, type ParsedAssetEmbed } from "@/lib/asset-embeds";
import { imageSizeCache } from "@/lib/image-size-cache";

/**
 * Pure helpers for Live mode's "rendered objects": the links, wiki links and
 * images that Live mode draws rendered instead of as Markdown source.
 *
 * Live mode's rule for these is **rendered by default, source on intent**:
 * moving the caret or a selection through the document never flips an object
 * between its rendered form and its source (which re-wraps the line or
 * collapses a whole image, so the page jumps). Source appears only when the
 * author edits the object's syntax, double-clicks it, steps into it with
 * ←/→, or asks for it from the object toolbar. The reveal bookkeeping lives in
 * `live-blocks.ts` (`liveRevealField`); this file only answers "what object is
 * at this offset" for both the reveal logic and the toolbar.
 */

export type InlineObjectKind = "link" | "wikiLink" | "image";

/**
 * An inline object in one line of Markdown. Offsets are relative to the line.
 * `labelFrom..labelTo` is the part Live mode keeps visible (a link's label);
 * everything else in `from..to` is hidden syntax. An image has no visible
 * text, so its label range is empty.
 */
export type InlineObject = {
  kind: InlineObjectKind;
  from: number;
  to: number;
  labelFrom: number;
  labelTo: number;
  /** A wiki link with an alias (`[[target|label]]`): its label is not its target. */
  aliased?: boolean;
};

/**
 * Whether the object's label can be emptied and the link kept: a Markdown
 * link's or a wiki alias, not a wiki link's target (an empty one is no link).
 */
export function keepsEmptyLabel(object: InlineObject) {
  return object.kind === "link" || (object.kind === "wikiLink" && object.aliased === true);
}

// Mirrors the Live preview pass in MarkdownEditor (`addLinkDecorations`,
// `addWikiLinkDecorations`, `addWikiImageDecorations`): an object is found here
// exactly when that pass would hide its syntax.
const markdownLinkPattern = /\[([^\]\n]+)]\(([^)\n]+)\)/g;
// A link whose label was deleted to be retyped (`[](url)`), not an image.
const emptyMarkdownLinkPattern = /(?<![![])\[]\(([^)\n]+)\)/g;
const wikiLinkPattern = /(?<!!)\[\[([^\]\n]+)\]\]/g;
const wikiImagePattern = /!\[\[([^\]\n]+)\]\]/g;
const inlineCodePattern = /`([^`\n]+)`/g;

export function inlineCodeRanges(text: string) {
  const ranges: Array<{ from: number; to: number }> = [];

  for (const match of text.matchAll(inlineCodePattern)) {
    if (match.index !== undefined) {
      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
  }

  return ranges;
}

/** Every inline object on a line, outside inline code. */
export function findInlineObjects(text: string): InlineObject[] {
  const code = inlineCodeRanges(text);
  const overlapsCode = (from: number, to: number) =>
    code.some((range) => from < range.to && to > range.from);
  const objects: InlineObject[] = [];

  for (const match of text.matchAll(wikiImagePattern)) {
    if (match.index === undefined) continue;
    const from = match.index;
    const to = from + match[0].length;
    const target = match[1].split("|", 2)[0]?.trim() ?? "";
    if (!safeExternalImageSrc(target) || overlapsCode(from, to)) continue;
    objects.push({ kind: "image", from, to, labelFrom: from, labelTo: from });
  }

  for (const match of text.matchAll(markdownLinkPattern)) {
    if (match.index === undefined) continue;
    const from = match.index;
    const to = from + match[0].length;
    if (overlapsCode(from, to)) continue;
    objects.push({ kind: "link", from, to, labelFrom: from + 1, labelTo: from + 1 + match[1].length });
  }

  for (const match of text.matchAll(emptyMarkdownLinkPattern)) {
    if (match.index === undefined) continue;
    const from = match.index;
    const to = from + match[0].length;
    if (overlapsCode(from, to)) continue;
    objects.push({ kind: "link", from, to, labelFrom: from + 1, labelTo: from + 1 });
  }

  for (const match of text.matchAll(wikiLinkPattern)) {
    if (match.index === undefined) continue;
    const from = match.index;
    const to = from + match[0].length;
    if (overlapsCode(from, to)) continue;
    const [target = ""] = match[1].split("|", 2);
    if (target.trim() && match[1] === `${target}|`) {
      // `[[target|]]`: an alias emptied to be retyped, an empty slot before `]]`.
      objects.push({ kind: "wikiLink", from, to, labelFrom: to - 2, labelTo: to - 2, aliased: true });
      continue;
    }
    const visible = wikiLinkVisibleRange(match[1]);
    if (!visible) continue;
    objects.push({
      kind: "wikiLink",
      from,
      to,
      labelFrom: from + 2 + visible.from,
      labelTo: from + 2 + visible.to,
      ...(visible.aliased ? { aliased: true } : {}),
    });
  }

  return objects.sort((a, b) => a.from - b.from);
}

/**
 * Where a wiki link's visible text lies in its body (the text between `[[`
 * and `]]`): the alias when it has one, else the target, trimmed. Null when
 * there is nothing to show. An emptied alias (`target|`) is handled by the
 * caller as an empty slot.
 */
export function wikiLinkVisibleRange(body: string): { from: number; to: number; aliased: boolean } | null {
  const bar = body.indexOf("|");
  const aliased = bar >= 0 && body.slice(bar + 1).trim() !== "";
  const start = aliased ? bar + 1 : 0;
  const end = aliased ? body.length : bar >= 0 ? bar : body.length;
  const part = body.slice(start, end);
  const trimmed = part.trim();
  if (!trimmed) return null;
  const from = start + (part.length - part.trimStart().length);
  return { from, to: from + trimmed.length, aliased };
}

/** The inline object whose span contains `offset` (inclusive of both ends). */
export function findInlineObjectAt(text: string, offset: number): InlineObject | null {
  return (
    findInlineObjects(text).find(
      (object) => offset >= object.from && offset <= object.to,
    ) ?? null
  );
}

/**
 * Whether `offset` sits inside the object's *hidden* syntax: a caret there is
 * invisible unless the source is shown, so the object must reveal.
 */
export function isInsideHiddenSyntax(object: InlineObject, offset: number) {
  if (object.kind === "image") {
    return offset > object.from && offset < object.to;
  }

  return (
    (offset > object.from && offset < object.labelFrom) ||
    (offset > object.labelTo && offset < object.to)
  );
}

/** Whether `offset` is in an object's visible label, either end included. */
export function isInLabel(object: InlineObject, offset: number) {
  return object.kind !== "image" && offset >= object.labelFrom && offset <= object.labelTo;
}

/*
 * Caret rules around a rendered (unrevealed) object, as in Notion: the hidden
 * syntax is never a place the caret can stand. A link's two visual edges are
 * each two document positions (`from`/`labelFrom`, `labelTo`/`to`); the caret
 * uses the *outside* one, so typing beside a link writes plain text and a
 * keypress never lands inside `](url)`. Offsets are relative to the line.
 */

/**
 * Where ← / → from `offset` should land, or null for ordinary motion. → past
 * a label's last character lands after the link; → from before a link passes
 * its first character. An image steps over as one unit.
 */
export function stepAroundInlineObjects(objects: readonly InlineObject[], offset: number, forward: boolean) {
  for (const object of objects) {
    const { from, to, labelFrom, labelTo } = object;

    if (object.kind === "image") {
      if (forward && offset >= from && offset < to) return to;
      if (!forward && offset > from && offset <= to) return from;
      continue;
    }

    if (labelFrom === labelTo) {
      // An empty label is one stop, like a one-character label: the slot.
      if (forward) {
        if (offset < from || offset >= to) continue;
        return offset < labelFrom ? labelFrom : to;
      }
      if (offset <= from || offset > to) continue;
      return offset > labelTo ? labelTo : from;
    }

    if (forward) {
      if (offset < from || offset >= to) continue;
      if (offset < labelFrom) return labelFrom + 1 >= labelTo ? to : labelFrom + 1;
      if (offset >= labelTo - 1) return to;
      return null;
    }

    if (offset <= from || offset > to) continue;
    if (offset > labelTo) return labelTo - 1 <= labelFrom ? from : labelTo - 1;
    if (offset <= labelFrom + 1) return from;
    return null;
  }

  return null;
}

/**
 * A caret that lands on a link's edge from a click, Home/End or ↑/↓ moves to
 * the outside position, so the next keystroke types beside the link instead
 * of extending its label (or, inside the hidden syntax, breaking it).
 */
export function outsideEdgeOffset(objects: readonly InlineObject[], offset: number) {
  for (const object of objects) {
    if (object.kind === "image") {
      if (offset > object.from && offset < object.to) return object.to;
      continue;
    }
    // An empty label's slot is where its new label is typed.
    if (object.labelFrom === object.labelTo && offset === object.labelFrom) return null;
    if (offset >= object.labelTo && offset < object.to) return object.to;
    if (offset > object.from && offset <= object.labelFrom) return object.from;
  }

  return null;
}

export type InlineDeletion =
  | { kind: "delete"; from: number; to: number }
  /** Delete as usual, from this outside edge (the char beside the object). */
  | { kind: "from"; offset: number };

/**
 * What Backspace (`backward`) or Delete does at `offset` beside a rendered
 * object, or null for the ordinary deletion. Backspace just after a link
 * removes the label's last character, never the hidden `)`; an image goes as
 * one unit. Removing a label's last character keeps the link, empty, so the
 * author can type a new label (2026-12-08); a link with an empty label goes
 * whole. A wiki link without an alias shows its target, and an empty target
 * is no link, so its last character takes the link with it.
 */
export function deletionAroundInlineObjects(
  objects: readonly InlineObject[],
  offset: number,
  backward: boolean,
): InlineDeletion | null {
  for (const object of objects) {
    const { from, to, labelFrom, labelTo } = object;

    if (object.kind === "image") {
      if (backward ? offset > from && offset <= to : offset >= from && offset < to) {
        return { kind: "delete", from, to };
      }
      continue;
    }

    // In an empty label's slot, either key takes the link.
    if (labelFrom === labelTo && offset === labelFrom) return { kind: "delete", from, to };

    // Whether this deletion takes the link whole rather than one character.
    const single = labelTo === labelFrom || (labelTo - labelFrom === 1 && !keepsEmptyLabel(object));

    if (backward) {
      if (offset > labelTo && offset <= to) {
        return single ? { kind: "delete", from, to } : { kind: "delete", from: labelTo - 1, to: labelTo };
      }
      if (offset > from && offset <= labelFrom) return { kind: "from", offset: from };
      continue;
    }

    if (offset >= from && offset < labelFrom) {
      return single ? { kind: "delete", from, to } : { kind: "delete", from: labelFrom, to: labelFrom + 1 };
    }
    if (offset >= labelTo && offset < to) return { kind: "from", offset: to };
  }

  return null;
}

export type InlineSpan = { from: number; to: number };

const wordCharacter = /[\p{L}\p{N}_]/u;

/**
 * What Ctrl+Backspace (`backward`) or Ctrl+Delete removes beside a rendered
 * link, or null for the ordinary deletion: the last (or first) word of its
 * label, with the spaces between that word and the caret, as a word deletion
 * in plain text does. When that is the whole label the link stays, empty
 * (as with Backspace, `deletionAroundInlineObjects`); an empty link, or a wiki
 * link's last word of target, goes whole. An image goes as one unit.
 */
export function wordDeletionAroundInlineObjects(
  objects: readonly InlineObject[],
  text: string,
  offset: number,
  backward: boolean,
): InlineSpan | null {
  for (const object of objects) {
    const { from, to, labelFrom, labelTo } = object;

    if (object.kind === "image") {
      if (backward ? offset > from && offset <= to : offset >= from && offset < to) return { from, to };
      continue;
    }

    if (labelFrom === labelTo && offset === labelFrom) return { from, to };
    if (backward ? !(offset > labelTo && offset <= to) : !(offset >= from && offset < labelFrom)) continue;
    if (labelFrom === labelTo) return { from, to };

    const step = backward ? -1 : 1;
    const at = (edge: number) => text[backward ? edge - 1 : edge] ?? "";
    let edge = backward ? labelTo : labelFrom;
    const inLabel = () => (backward ? edge > labelFrom : edge < labelTo);

    while (inLabel() && /\s/.test(at(edge))) edge += step;
    const word = wordCharacter.test(at(edge));
    while (inLabel() && !/\s/.test(at(edge)) && wordCharacter.test(at(edge)) === word) edge += step;

    if (!inLabel()) return keepsEmptyLabel(object) ? { from: labelFrom, to: labelTo } : { from, to };
    return backward ? { from: edge, to: labelTo } : { from: labelFrom, to: edge };
  }

  return null;
}

/**
 * Typing (or pasting) over a selection that holds exactly one link, its whole
 * label and nothing else, renames it (2026-12-08): the text becomes the label
 * and the link keeps its address. A wiki link without an alias gains one, so
 * its target stays. Returns the change, or null when this is not a rename (the
 * selection reaches past the link, or the text could not be a label).
 * Offsets share the objects' coordinates.
 */
export function labelRenameForSelection(
  objects: readonly InlineObject[],
  from: number,
  to: number,
  inserted: string,
): { from: number; to: number; insert: string } | null {
  if (!inserted || /[\n[\]]/.test(inserted)) return null;

  const object = objects.find(
    (candidate) =>
      candidate.kind !== "image" &&
      ((from === candidate.from && to === candidate.to) ||
        (from === candidate.labelFrom && to === candidate.labelTo && from < to)),
  );

  if (!object) return null;

  if (object.kind === "wikiLink" && !object.aliased) {
    return inserted.includes("|") ? null : { from: object.to - 2, to: object.to - 2, insert: `|${inserted}` };
  }

  if (object.kind === "wikiLink" && inserted.includes("|")) return null;
  return { from: object.labelFrom, to: object.labelTo, insert: inserted };
}

/**
 * The link with an empty label, `[](url)`, whose brackets hold `offset`, with
 * the `!` of an image form. Nothing is left of such a link but its address,
 * so Backspace there removes it whole instead of leaving `](url)`.
 */
export function emptyLinkAround(text: string, offset: number): InlineSpan | null {
  if (text[offset - 1] !== "[" || text[offset - 2] === "[") return null;
  const rest = text.slice(offset).match(/^\]\([^)\n]*\)/);
  if (!rest) return null;
  const from = offset - 1 - (text[offset - 2] === "!" ? 1 : 0);
  if (inlineCodeRanges(text).some((range) => from < range.to && offset + rest[0].length > range.from)) return null;
  return { from, to: offset + rest[0].length };
}

/*
 * A selection around a rendered link takes the text the author sees: a link's
 * hidden syntax goes with a selection exactly when its whole label does. A
 * selection that starts at a link's right edge (or ends at its left edge)
 * leaves the link out, and one that holds only part of a label holds none of
 * the hidden syntax. Without this, deleting from the end of a link to the next
 * line took `](url)` along and left `[label` behind.
 */

/**
 * The span a selection `from..to` really covers: its ends moved out of hidden
 * syntax, so a link is either left out or (with its whole label selected)
 * taken whole. An image is one unit. Offsets share the objects' coordinates
 * and may lie outside their line.
 */
export function selectionAroundInlineObjects(
  objects: readonly InlineObject[],
  from: number,
  to: number,
): InlineSpan {
  let start = from;
  let end = to;

  for (const object of objects) {
    if (end <= object.from || start >= object.to) continue;

    if (object.kind === "image") {
      start = Math.min(start, object.from);
      end = Math.max(end, object.to);
    } else if (start >= object.labelTo) {
      // Only the hidden end of the link: the selection starts after it.
      start = object.to;
      end = Math.max(end, start);
    } else if (end <= object.labelFrom) {
      end = object.from;
      start = Math.min(start, end);
    } else if (start <= object.labelFrom && end >= object.labelTo) {
      start = Math.min(start, object.from);
      end = Math.max(end, object.to);
    }
  }

  return { from: start, to: end };
}

/**
 * What a selection `from..to` holds, as the pieces of source to delete or
 * copy, and where text typed over it goes. A link with only part of its label
 * selected keeps its hidden syntax, so the pieces skip it.
 */
export function selectedPiecesAroundInlineObjects(
  objects: readonly InlineObject[],
  from: number,
  to: number,
): { pieces: InlineSpan[]; caret: number } {
  const span = selectionAroundInlineObjects(objects, from, to);
  let pieces: InlineSpan[] = [span];
  let caret = span.from;

  for (const object of objects) {
    if (object.kind === "image" || span.to <= object.from || span.from >= object.to) continue;
    if (span.from <= object.from && span.to >= object.to) continue;

    const hidden = [
      { from: object.from, to: object.labelFrom },
      { from: object.labelTo, to: object.to },
    ];
    pieces = pieces.flatMap((piece) =>
      hidden.reduce<InlineSpan[]>(
        (kept, gap) =>
          kept.flatMap((part) => [
            { from: part.from, to: Math.min(part.to, gap.from) },
            { from: Math.max(part.from, gap.to), to: part.to },
          ]),
        [piece],
      ),
    );

    if (caret > object.from && caret < object.labelFrom) caret = object.from;
  }

  return { pieces: pieces.filter((piece) => piece.from < piece.to), caret };
}

export type StandaloneImage =
  | { variant: "asset"; parsed: ParsedAssetEmbed }
  | {
      variant: "external";
      syntax: "wiki" | "markdown";
      src: string;
      alt: string;
    };

const standaloneWikiImagePattern = /^!\[\[([^\]\n]+)\]\]$/;
const standaloneMarkdownImagePattern =
  /^!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^\s)\n]+)(?:\s+"[^"\n]*")?\s*\)$/;

/**
 * A line that is only an image: `![[asset:id|label]]{…}`, `![[https://…]]`, or
 * `![alt](url)`. These render in Live mode as a block the author selects and
 * formats, never collapsing back to a line of source while the caret passes.
 */
export function parseStandaloneImageLine(text: string): StandaloneImage | null {
  const trimmed = text.trim();

  if (!trimmed.startsWith("![")) {
    return null;
  }

  const asset = parseAssetEmbedSource(trimmed);

  if (asset) {
    return { variant: "asset", parsed: asset };
  }

  const wiki = trimmed.match(standaloneWikiImagePattern);

  if (wiki) {
    const [target = "", alt = ""] = wiki[1].split("|", 2);
    const src = safeExternalImageSrc(target.trim());
    return src
      ? { variant: "external", syntax: "wiki", src, alt: alt.trim() || target.trim() }
      : null;
  }

  const markdown = trimmed.match(standaloneMarkdownImagePattern);

  if (markdown) {
    const src = markdown[2].replace(/^<|>$/g, "");
    // The same protocols Read mode renders (`allowedImageProtocol`).
    return /^(https?:|\/(?!\/))/i.test(src)
      ? { variant: "external", syntax: "markdown", src, alt: markdown[1].trim() }
      : null;
  }

  return null;
}

/**
 * Rewrites an external image line with a new alt text or URL, keeping the
 * syntax the author used.
 */
export function formatExternalImageSource(
  image: Extract<StandaloneImage, { variant: "external" }>,
  next: { src?: string; alt?: string },
) {
  const src = next.src ?? image.src;
  const alt = next.alt ?? image.alt;

  if (image.syntax === "wiki") {
    return alt && alt !== src ? `![[${src}|${alt}]]` : `![[${src}]]`;
  }

  return `![${alt}](${/[\s()]/.test(src) ? `<${src}>` : src})`;
}

export function safeExternalImageSrc(target: string) {
  let url: URL;

  try {
    url = new URL(target);
  } catch {
    return null;
  }

  return url.protocol === "https:" || url.protocol === "http:"
    ? url.toString()
    : null;
}

/**
 * Natural sizes of images this browser has loaded, by URL (`imageSizeCache`,
 * shared with Read mode and kept across reloads), so an image that leaves the
 * viewport (CodeMirror drops off-screen DOM), is re-rendered after an edit, or
 * is opened again later reserves its exact space instead of starting at a
 * placeholder size and moving the document when it loads.
 */
export function rememberImageSize(src: string, width: number, height: number) {
  imageSizeCache.remember(src, width, height);
}

export function knownImageSize(src: string) {
  return imageSizeCache.get(src);
}

const maxRememberedImages = 500;

/** Last rendered height of a block widget, by a key of what it shows. */
const renderedBlockHeights = new Map<string, number>();

export function rememberBlockHeight(key: string, height: number) {
  if (!(height > 0)) return;
  renderedBlockHeights.delete(key);
  renderedBlockHeights.set(key, height);

  if (renderedBlockHeights.size > maxRememberedImages) {
    const oldest = renderedBlockHeights.keys().next().value;
    if (oldest !== undefined) renderedBlockHeights.delete(oldest);
  }
}

export function knownBlockHeight(key: string) {
  return renderedBlockHeights.get(key) ?? -1;
}
