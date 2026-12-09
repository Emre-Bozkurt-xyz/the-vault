import { findInlineObjects } from "@/components/markdown/live-objects";
import { escapeWikiLinkLabel } from "@/lib/wiki-links";

/**
 * Pure half of the link panel (`link-panel.tsx`, 2026-12-08): what the panel
 * opens on, what it writes, and which documents it suggests. The panel itself
 * is a CodeMirror tooltip; everything here is unit-tested.
 */

/** A document the Link field can point at: a wiki-link key such as `doc:<id>`. */
export type LinkPanelDocument = { key: string; title: string; detail: string };

/** Where a link points: a web address, or a document by its wiki-link key. */
export type LinkPanelTarget =
  | { kind: "url"; url: string }
  | { kind: "document"; key: string; title: string };

/** What the panel edits: the source range it replaces, and the link's parts. */
export type LinkPanelRequest = {
  from: number;
  to: number;
  text: string;
  target: LinkPanelTarget | null;
  /** The range is an existing link (so the panel offers Remove link). */
  editing: boolean;
};

const schemePattern = /^([a-z][a-z0-9+.-]*):/i;
const allowedSchemes = new Set(["http", "https", "mailto", "tel"]);

/**
 * The address to write for what the author typed in the Link field, or null
 * when it is not one: `https://…`, `mailto:…`, an in-app path or `#anchor` as
 * written, a bare domain (`example.com/page`) with `https://` added. Other
 * schemes (`javascript:`) are refused.
 */
export function normalizeLinkUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return null;

  const scheme = value.match(schemePattern)?.[1]?.toLowerCase();
  if (scheme) {
    // `localhost:3000` reads as a scheme; a port is digits.
    if (!/^[a-z][a-z0-9+.-]*:\d/i.test(value)) return allowedSchemes.has(scheme) ? value : null;
  }

  if (value.startsWith("/") || value.startsWith("#")) return value;
  if (/^(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#].*)?$/i.test(value)) return `https://${value}`;
  return null;
}

/** Whether the Link field holds an address rather than words to search documents by. */
export function looksLikeUrl(raw: string) {
  return normalizeLinkUrl(raw) !== null;
}

/** A Markdown link label: one line, brackets escaped so the link stays whole. */
function markdownLabel(text: string) {
  return text.replace(/\s*\n\s*/g, " ").replace(/([[\]])/g, "\\$1");
}

/** The Markdown the panel writes for `text` pointing at `target`. */
export function linkMarkdown(text: string, target: LinkPanelTarget) {
  if (target.kind === "document") {
    const label = escapeWikiLinkLabel(text) || escapeWikiLinkLabel(target.title) || target.key;
    return `[[${target.key}|${label}]]`;
  }

  const destination = /[\s()<>]/.test(target.url) ? `<${target.url}>` : target.url;
  return `[${markdownLabel(text.trim() || target.url)}](${destination})`;
}

/**
 * Documents whose title matches `query`, best first: titles that start with
 * it, then words that do, then the rest; at most `limit`.
 */
export function matchingDocuments(documents: readonly LinkPanelDocument[], query: string, limit = 6) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const rank = (title: string) => {
    const lower = title.toLowerCase();
    if (lower.startsWith(needle)) return 0;
    if (lower.split(/[\s/_-]+/).some((word) => word.startsWith(needle))) return 1;
    return lower.includes(needle) ? 2 : -1;
  };

  return documents
    .map((document) => ({ document, rank: rank(document.title) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.document.title.localeCompare(b.document.title))
    .slice(0, limit)
    .map((entry) => entry.document);
}

/**
 * What the panel opens on for a selection `from..to` in `lineText` (which
 * starts at `lineFrom`): the link the selection is in, to edit it, or the
 * selected words, to link them. A selection over several lines links nothing
 * and inserts at its head.
 */
export function linkPanelRequestAt(
  lineText: string,
  lineFrom: number,
  from: number,
  to: number,
  head: number,
  titleFor: (key: string) => string | null,
): LinkPanelRequest {
  const lineTo = lineFrom + lineText.length;

  if (from >= lineFrom && to <= lineTo) {
    const link = findInlineObjects(lineText).find(
      (object) => object.kind !== "image" && from - lineFrom >= object.from && to - lineFrom <= object.to,
    );

    if (link) {
      const source = lineText.slice(link.from, link.to);
      const label = lineText.slice(link.labelFrom, link.labelTo);
      const range = { from: lineFrom + link.from, to: lineFrom + link.to, editing: true };

      if (link.kind === "wikiLink") {
        const body = source.slice(2, -2);
        const bar = body.indexOf("|");
        const key = (bar >= 0 ? body.slice(0, bar) : body).trim();
        return {
          ...range,
          text: link.aliased ? label : "",
          target: { kind: "document", key, title: titleFor(key) ?? key },
        };
      }

      const destination = source.slice(link.labelTo - link.from + 2, -1).trim();
      const url = destination.replace(/\s+"[^"\n]*"$/, "").replace(/^<|>$/g, "");
      return { ...range, text: label, target: { kind: "url", url } };
    }

    return { from, to, text: lineText.slice(from - lineFrom, to - lineFrom), target: null, editing: false };
  }

  return { from: head, to: head, text: "", target: null, editing: false };
}
