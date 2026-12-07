import { EditorSelection, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

import { parseWikiLinkParts } from "@/lib/wiki-links";

export type LiveLinkTarget =
  | { kind: "wiki"; target: string; fragment: string | null }
  | { kind: "url"; url: string };

const markdownLinkPattern = /\[([^\]\n]+)\]\((<[^>\n]+>|[^)\s\n]+)(?:\s+"[^"\n]*")?\)/g;
const bareUrlPattern = /<?(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])>?/g;
/** Destinations a link may be followed to: the web, mail, or a page of this app. */
const followableUrl = /^(https?:|mailto:|\/(?!\/))/i;

/**
 * The wiki link occupying `offset` within `lineText`, or null.
 *
 * Matched against the whole `[[…]]` span rather than just the visible label: the
 * hovered element's position resolves to somewhere inside the link, and which
 * exact character it lands on depends on how much of the syntax is currently
 * hidden.
 */
export function findWikiLinkAt(
  lineText: string,
  offset: number,
): { target: string; label: string; fragment: string | null } | null {
  for (const match of lineText.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]/g)) {
    if (match.index === undefined) {
      continue;
    }

    if (offset < match.index || offset > match.index + match[0].length) {
      continue;
    }

    const parts = parseWikiLinkParts("", match[1]);
    return parts.target ? { target: parts.target, label: parts.label, fragment: parts.fragment } : null;
  }

  return null;
}

/** The link at `offset` in a line of Markdown: a wiki link, a `[label](url)`, or a bare URL. */
export function findLinkAt(lineText: string, offset: number): LiveLinkTarget | null {
  const wiki = findWikiLinkAt(lineText, offset);
  if (wiki) return { kind: "wiki", target: wiki.target, fragment: wiki.fragment };
  for (const match of lineText.matchAll(markdownLinkPattern)) {
    const start = match.index ?? 0;
    if (offset < start || offset > start + match[0].length) continue;
    const url = match[2].replace(/^<|>$/g, "");
    return followableUrl.test(url) ? { kind: "url", url } : null;
  }
  for (const match of lineText.matchAll(bareUrlPattern)) {
    const start = match.index ?? 0;
    if (offset >= start && offset <= start + match[0].length) return { kind: "url", url: match[1] };
  }
  return null;
}

/**
 * Bare URLs in a line (`https://…`, `<https://…>`) that Read mode turns into
 * links: the ranges Live mode draws as links. A URL that is part of other
 * syntax (a link or image destination, a wiki link, an HTML tag) is not one.
 */
export function bareUrlRanges(lineText: string): Array<{ from: number; to: number }> {
  const taken: Array<{ from: number; to: number }> = [];
  for (const pattern of [/!?\[\[[^\]\n]+\]\]/g, /!?\[[^\]\n]*\]\([^)\n]*\)/g, /<[a-z/!][^>\n]*>/gi]) {
    for (const match of lineText.matchAll(pattern)) {
      // `<https://…>` is an autolink, not a tag.
      if (/^<https?:\/\//i.test(match[0])) continue;
      taken.push({ from: match.index ?? 0, to: (match.index ?? 0) + match[0].length });
    }
  }

  const ranges: Array<{ from: number; to: number }> = [];
  for (const match of lineText.matchAll(bareUrlPattern)) {
    const from = (match.index ?? 0) + match[0].indexOf(match[1]);
    const to = from + match[1].length;
    if (taken.some((range) => from < range.to && to > range.from)) continue;
    ranges.push({ from, to });
  }
  return ranges;
}

/** A link's visible text in a Live-mode line (`MarkdownEditor`'s mark decorations). */
const inlineLinkSelector = ".vault-cm-preview-link, .vault-cm-preview-wiki-link";
/**
 * A link inside a rendered object. Blocks draw their Markdown with links
 * disabled, where each link is a `<span data-href>` (`MarkdownDocument`) and a
 * link to a document that doesn't exist yet a `<span data-wiki-target>`; an
 * HTML preview keeps the author's own `<a href>`.
 */
const renderedLinkSelector = "[data-href], [data-wiki-target], a[href]";
const renderedHostSelector = "[data-live-block], .vault-cm-html-preview, .vault-cm-html-inline-preview";

export type RenderedLink = {
  element: HTMLElement;
  /** Null for a link that goes nowhere followable (`#…`, an unsafe scheme). */
  target: LiveLinkTarget | null;
};

/**
 * The rendered link under a DOM node of the editor: one drawn in a line of
 * text, or one inside a rendered table, callout, embed or HTML preview. Source
 * text that merely contains a link is not one (see `findLinkAt` for that).
 */
export function renderedLinkAt(view: EditorView, node: EventTarget | null): RenderedLink | null {
  const start = node instanceof Element ? node : node instanceof Node ? node.parentElement : null;
  if (!start || !view.contentDOM.contains(start)) return null;

  const rendered = start.closest<HTMLElement>(renderedLinkSelector);
  if (rendered && view.contentDOM.contains(rendered) && rendered.closest(renderedHostSelector)) {
    const wikiTarget = rendered.dataset.wikiTarget;
    if (wikiTarget) {
      return { element: rendered, target: { kind: "wiki", target: wikiTarget, fragment: null } };
    }
    const href = rendered.dataset.href ?? rendered.getAttribute("href") ?? "";
    return { element: rendered, target: followableUrl.test(href) ? { kind: "url", url: href } : null };
  }

  const inline = start.closest<HTMLElement>(inlineLinkSelector);
  if (!inline || !view.contentDOM.contains(inline)) return null;

  let position: number;
  try {
    position = view.posAtDOM(inline);
  } catch {
    // The span can be detached between the event and this call.
    return null;
  }
  const line = view.state.doc.lineAt(position);
  return { element: inline, target: findLinkAt(line.text, position - line.from) };
}

/** Dispatch after the link map changes, so greyed-out links are checked again. */
export const refreshUnresolvedLinks = StateEffect.define<null>();

const unresolvedMark = Decoration.mark({
  class: "vault-cm-wiki-unresolved",
  attributes: { title: "No document called this yet. Click to create it" },
});

/** A press that moves less than this is a click; more starts a selection. */
const dragThresholdPx = 5;

/**
 * Following links in the editor.
 *
 * A rendered link (Live mode) opens on a plain click, like a link anywhere
 * else; Ctrl/Cmd+click or a middle-click opens it in a new tab. A press that
 * turns into a drag selects text as usual, and Alt+click puts the caret in
 * the link without following it (the link toolbar then edits it).
 *
 * Link syntax shown as source (Source mode, or a link revealed for editing)
 * is text: a click edits it and Ctrl/Cmd+click follows it (Shift for a new
 * tab).
 *
 * `[[links]]` to documents that don't exist yet are greyed out: following one
 * creates the document (`onOpen` decides what happens).
 */
export function createLiveLinkOpenExtension({
  onOpen,
  isUnresolved,
}: {
  onOpen: (target: LiveLinkTarget, options: { newTab: boolean }) => void;
  /** Whether a `[[target]]` names a document that doesn't exist yet. */
  isUnresolved: (target: string) => boolean;
}) {
  /** The link in the source text under the pointer (never inside a rendered block). */
  const sourceLinkAt = (view: EditorView, event: MouseEvent): LiveLinkTarget | null => {
    if (event.target instanceof Element && event.target.closest("[data-live-block]")) return null;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return null;
    const line = view.state.doc.lineAt(pos);
    return findLinkAt(line.text, pos - line.from);
  };

  const unresolved = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        const refreshed = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshUnresolvedLinks)));
        if (update.docChanged || update.viewportChanged || refreshed) this.decorations = this.build(update.view);
      }
      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        for (const { from, to } of view.visibleRanges) {
          for (let pos = from; pos <= to; ) {
            const line = view.state.doc.lineAt(pos);
            for (const match of line.text.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]/g)) {
              const parts = parseWikiLinkParts("", match[1]);
              if (!parts.target || !isUnresolved(parts.target)) continue;
              const visible = wikiLinkVisibleText(match[1]);
              const startInMatch = match[0].indexOf(visible);
              if (!visible || startInMatch < 0 || match.index === undefined) continue;
              const start = line.from + match.index + startInMatch;
              builder.add(start, start + visible.length, unresolvedMark);
            }
            pos = line.to + 1;
          }
        }
        return builder.finish();
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );

  // Where the button went down on a rendered link, to tell a click from a drag.
  let press: { x: number; y: number } | null = null;
  const moved = (event: MouseEvent) =>
    press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= dragThresholdPx;

  /**
   * A press on a rendered link leaves the selection alone until it becomes a
   * drag: a click opens the link, and must not also move the caret into it.
   */
  const linkPress = EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0 || event.shiftKey || event.altKey) return null;
    if (!renderedLinkAt(view, event.target)) return null;

    const origin = { x: event.clientX, y: event.clientY };
    let initial = view.state.selection;
    let anchor: number | null = null;

    return {
      get(current) {
        if (anchor === null) {
          if (Math.hypot(current.clientX - origin.x, current.clientY - origin.y) < dragThresholdPx) return initial;
          anchor = view.posAtCoords(origin, false);
        }
        return EditorSelection.create([
          EditorSelection.range(anchor, view.posAtCoords({ x: current.clientX, y: current.clientY }, false)),
        ]);
      },
      update(update) {
        if (!update.docChanged) return;
        initial = initial.map(update.changes);
        if (anchor !== null) anchor = update.changes.mapPos(anchor);
      },
    };
  });

  const clicks = EditorView.domEventHandlers({
    mousedown(event, view) {
      press = null;
      // A middle press on a link: `auxclick` opens it. Prevented here so the
      // browser doesn't start autoscroll (or paste) instead, which it does
      // for anything that isn't an `<a>`.
      if (event.button === 1 && (renderedLinkAt(view, event.target)?.target || sourceLinkAt(view, event))) {
        event.preventDefault();
        return true;
      }
      if (event.button !== 0) return false;

      if (renderedLinkAt(view, event.target)) {
        // `linkPress` holds the selection; `click` opens the link.
        press = { x: event.clientX, y: event.clientY };
        return false;
      }

      if (!(event.ctrlKey || event.metaKey)) return false;
      const target = sourceLinkAt(view, event);
      if (!target) return false;
      event.preventDefault();
      onOpen(target, { newTab: event.shiftKey });
      return true;
    },
    click(event, view) {
      const link = renderedLinkAt(view, event.target);
      if (!link) return false;
      // Never the browser's own navigation, which would reload the app.
      event.preventDefault();
      const dragged = moved(event);
      press = null;
      if (event.button !== 0 || event.shiftKey || event.altKey || dragged || !link.target) return true;
      onOpen(link.target, { newTab: event.ctrlKey || event.metaKey });
      return true;
    },
    auxclick(event, view) {
      if (event.button !== 1) return false;
      const rendered = renderedLinkAt(view, event.target);
      const target = rendered ? rendered.target : sourceLinkAt(view, event);
      if (rendered) event.preventDefault();
      if (!target) return Boolean(rendered);
      event.preventDefault();
      onOpen(target, { newTab: true });
      return true;
    },
  });

  return [unresolved, linkPress, clicks];
}

/** The part of a `[[target|label]]` body Live mode leaves visible. */
function wikiLinkVisibleText(body: string) {
  const separator = body.search(/\\?\|/);
  if (separator < 0) return body.trim();
  const label = body.slice(separator).replace(/^\\?\|/, "").trim();
  return label || body.slice(0, separator).trim();
}
