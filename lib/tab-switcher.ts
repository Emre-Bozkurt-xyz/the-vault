// The pure half of the workspace tab switcher (Ctrl+Tab in the desktop app):
// the most-recently-used order of tabs, the switcher's selection, how a key
// pressed while the switcher is open is read, and the text of a tab's preview
// card. The React side is components/workspace/TabSwitcher.tsx.

import { matchesBinding, parseBinding } from "@/lib/shortcuts/binding";
import {
  documentExcerpt,
  parseWikiDocTarget,
  wikiDocKey,
  wikiGuideKey,
  wikiPublicKey,
} from "@/lib/wiki-links";

/** How many hrefs the recent-tabs list remembers (more than tabs can be open). */
export const maxRecentTabs = 50;

/** `href` moved to the front of the recent-tabs list. */
export function touchRecent(
  order: readonly string[],
  href: string,
  max = maxRecentTabs,
): string[] {
  if (order[0] === href) return [...order];
  return [href, ...order.filter((entry) => entry !== href)].slice(0, max);
}

/** The recent-tabs list without `hrefs` (closed or removed tabs). */
export function forgetRecent(order: readonly string[], hrefs: Iterable<string>): string[] {
  const gone = new Set(hrefs);
  return order.filter((entry) => !gone.has(entry));
}

/**
 * The open tabs in switcher order: the active tab first, then the other open
 * tabs from most to least recently used, then any open tab the list has never
 * seen, in tab-strip order. Every open tab appears exactly once.
 */
export function recentTabOrder(
  order: readonly string[],
  openHrefs: readonly string[],
  activeHref: string | null,
): string[] {
  const open = new Set(openHrefs);
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (href: string) => {
    if (open.has(href) && !seen.has(href)) {
      seen.add(href);
      result.push(href);
    }
  };
  if (activeHref) add(activeHref);
  for (const href of order) add(href);
  for (const href of openHrefs) add(href);
  return result;
}

export type SwitchDirection = 1 | -1;

/**
 * Where the highlight starts: the previously used tab going forward, the
 * least recently used going backward (Ctrl+Shift+Tab).
 */
export function initialSwitcherIndex(count: number, direction: SwitchDirection): number {
  if (count <= 1) return 0;
  return direction === 1 ? 1 : count - 1;
}

/** One step along the list, wrapping at both ends. */
export function stepSwitcherIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/** The modifiers that keep the switcher open while held. */
export type HoldModifiers = { ctrl: boolean; meta: boolean; alt: boolean };

/**
 * The modifiers of `binding` the user holds to keep the switcher open (Shift
 * only picks the direction). Null when the chord has none, e.g. a bare F6: that
 * switches at once, with no list to browse.
 */
export function holdModifiersFor(binding: string | null, isMac: boolean): HoldModifiers | null {
  const parsed = binding ? parseBinding(binding) : null;
  if (!parsed) return null;
  const hold = {
    ctrl: parsed.ctrl || (parsed.mod && !isMac),
    meta: parsed.meta || (parsed.mod && isMac),
    alt: parsed.alt,
  };
  return hold.ctrl || hold.meta || hold.alt ? hold : null;
}

type ModifierState = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey">;

/** True once any of the held modifiers is up: the moment the switcher commits. */
export function holdReleased(event: ModifierState, hold: HoldModifiers): boolean {
  return (
    (hold.ctrl && !event.ctrlKey) ||
    (hold.meta && !event.metaKey) ||
    (hold.alt && !event.altKey)
  );
}

/**
 * What a key pressed while the switcher is open does:
 * - `next` / `prev`: move the highlight;
 * - `commit`: switch to the highlighted tab now (Enter);
 * - `cancel`: close the switcher and stay (Escape);
 * - `ignore`: a modifier going down, nothing to do;
 * - `dismiss`: any other key closes the switcher and goes on to do its usual
 *   job (Ctrl+W after Ctrl+Tab still closes the current tab).
 */
export type SwitcherKeyAction = "next" | "prev" | "commit" | "cancel" | "ignore" | "dismiss";

const modifierKeys = new Set(["Control", "Shift", "Alt", "Meta", "OS", "AltGraph", "CapsLock"]);

export function switcherKeyAction(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  bindings: { forward: string | null; back: string | null; isMac: boolean },
): SwitcherKeyAction {
  const keyEvent = event as KeyboardEvent;
  if (modifierKeys.has(event.key)) return "ignore";
  if (event.key === "Escape") return "cancel";
  if (event.key === "Enter") return "commit";
  if (bindings.forward && matchesBinding(keyEvent, bindings.forward, bindings.isMac)) return "next";
  if (bindings.back && matchesBinding(keyEvent, bindings.back, bindings.isMac)) return "prev";
  if (event.key === "Tab") return event.shiftKey ? "prev" : "next";
  if (event.key === "ArrowRight" || event.key === "ArrowDown") return "next";
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") return "prev";
  return "dismiss";
}

/**
 * The wiki-link key whose body previews the page a tab shows (a document, a
 * guide or a public page), or null for a tab with no text of its own (the
 * new-tab page, assets, settings, ...).
 */
export function tabPreviewKey(href: string): string | null {
  const path = href.split(/[?#]/)[0] ?? href;
  const doc = path.match(/^\/docs\/([^/]+)$/);
  if (doc) {
    const id = parseWikiDocTarget(safeDecode(doc[1]!));
    return id ? wikiDocKey(id) : null;
  }
  const guide = path.match(/^\/docs\/guides\/([^/]+)$/);
  if (guide) return wikiGuideKey(safeDecode(guide[1]!));
  const publicPage = path.match(/^\/workspace\/public\/([^/]+)$/);
  if (publicPage) return wikiPublicKey(safeDecode(publicPage[1]!));
  return null;
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The first few lines of a document as plain text for a preview card: no
 * frontmatter, no leading title, no code fences, and Markdown marks reduced to
 * the words they decorate.
 */
export function tabPreviewLines(markdown: string | null | undefined, maxLines = 4): string[] {
  const excerpt = documentExcerpt(markdown, null, { lines: maxLines * 2, chars: 600 });
  if (!excerpt) return [];
  const lines: string[] = [];
  for (const raw of excerpt.split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) continue;
    const text = plainMarkdownLine(raw);
    if (text) lines.push(text);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

function plainMarkdownLine(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(>\s*)+/, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "")
    .replace(/^\s*[-*+]\s+/, "• ")
    .replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    // A bare `[[doc:<id>]]` names nothing a reader would recognise.
    .replace(/\[\[([^\]]*)\]\]/g, (_, target: string) =>
      parseWikiDocTarget(target) ? "" : target.replace(/#.*$/, ""),
    )
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?!\s)(.+?)(?<!\s)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
