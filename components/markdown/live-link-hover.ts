import {
  MapMode,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

import { renderedLinkAt } from "@/components/markdown/live-link-open";
import type { WikiLinkInfo } from "@/lib/extension-api";
import {
  buildWikiLinkTargetsByHref,
  documentExcerpt,
  hrefWithoutFragment,
  wikiKeyForTarget,
  type WikiLinkResolutionMap,
} from "@/lib/wiki-links";

/**
 * Live-mode preview cards for links: a document's start, a web page's card, or
 * whatever an extension previews (`docs/23_EXTENSION_SDK_PLAN.md` §6; the
 * dictionary's definition cards were the first use).
 *
 * In the editor a card opens only while Ctrl/Cmd is held over a link: the
 * pointer crosses links all the time while writing, and a plain click already
 * opens them.
 *
 * The card itself is the same React component the read surfaces use — this
 * module only answers "which link, anchored to which element", and hands that
 * to the editor, which asks the extensions what the card shows. Two things
 * follow from that split:
 *
 * - Nothing here is baked into a decoration. Resolving the target from live
 *   document state on hover is both less code and *more* correct than a
 *   `data-` attribute captured when a decoration was built, which can be stale
 *   by the time the pointer arrives.
 * - The Live-mode link keeps its existing wiki-link styling: a wiki link in the
 *   editor already announces itself.
 */
export type LinkHoverTarget = {
  anchor: HTMLElement;
  link: WikiLinkInfo;
  /** Set for a web link (`[label](https://…)`): the card shows the page's preview. */
  url?: string;
};

/** The rendered card, matched to keep it open while the pointer is inside. */
const cardClass = "vault-md-definition-card";

/** True for a resolution-map key that names a document by title. */
export function isTitleLinkKey(key: string) {
  return key.startsWith("title:") && key.length > "title:".length;
}

/**
 * The link under the hovered DOM node as something a card can show, or null:
 * a link drawn in a line of text, or one inside a rendered table, callout or
 * embed.
 *
 * An unresolved wiki link is returned (as `resolved: false`) only when it names
 * a document by title: that is something an extension may offer to create,
 * while an unresolved `[[doc:…]]` or `[[public:…]]` is just a broken reference.
 */
export function findLinkAtNode(
  view: EditorView,
  node: EventTarget | null,
  wikiLinks: WikiLinkResolutionMap,
): LinkHoverTarget | null {
  const rendered = renderedLinkAt(view, node);
  if (!rendered?.target) return null;
  const anchor = rendered.element;
  const label = anchor.textContent?.trim() ?? "";

  if (rendered.target.kind === "url") {
    const url = rendered.target.url;
    if (/^https?:\/\//i.test(url)) {
      return {
        anchor,
        url,
        link: { target: url, label, href: url, resolved: true, isDefinition: false, preview: null, excerpt: null, occurrence: 0 },
      };
    }
    // A page of this app: a document the reader can open previews like its wiki link.
    if (!url.startsWith("/")) return null;
    const known = buildWikiLinkTargetsByHref(wikiLinks).get(hrefWithoutFragment(url));
    return {
      anchor,
      link: {
        target: known?.label ?? url,
        label: known?.label ?? label,
        href: url,
        resolved: true,
        isDefinition: Boolean(known?.isDefinition),
        preview: known?.preview ?? null,
        excerpt: known ? documentExcerpt(known.markdown, url) : null,
        occurrence: 0,
      },
    };
  }

  const { target, fragment } = rendered.target;
  const key = wikiKeyForTarget(target);
  const resolution = wikiLinks[key];

  if (!resolution || resolution.status !== "resolved") {
    return (!resolution || resolution.status === "unresolved") && isTitleLinkKey(key)
      ? {
          anchor,
          link: {
            target,
            label: label || target,
            href: null,
            resolved: false,
            isDefinition: false,
            preview: null,
            excerpt: null,
            occurrence: 0,
          },
        }
      : null;
  }

  // `[[Doc#Section]]` points into the document: the card and "Open" go there.
  const href =
    resolution.href && fragment
      ? `${resolution.href.split("#")[0]}#${encodeURIComponent(fragment)}`
      : (resolution.href ?? null);

  return {
    anchor,
    link: {
      target,
      label: resolution.label ?? (label || target),
      href,
      resolved: true,
      isDefinition: Boolean(resolution.isDefinition),
      preview: resolution.preview ?? null,
      excerpt: documentExcerpt(resolution.embedMarkdown, href),
      occurrence: 0,
    },
  };
}

const isModifierKey = (key: string) => key === "Control" || key === "Meta" || key === "Shift" || key === "Alt";

/**
 * Hover plumbing for the Live-mode card.
 *
 * A card opens when the pointer is on a link with Ctrl/Cmd held: either the
 * pointer arrives with the key down, or the key goes down (and stays down for
 * a moment, so a shortcut like Ctrl+S opens nothing) while the pointer rests
 * on the link. Once open it stays until the pointer leaves the link and the
 * card, whether or not the key is still held: the card scrolls and has its own
 * way into the document, so being able to travel into it is not optional.
 *
 * Every timer lives in this closure, and the card itself is plain React with no
 * callbacks pointing back here. That split is deliberate: the editor builds its
 * extensions inside a `useMemo`, so anything the extension reads through a React
 * ref becomes a render-time ref access, and a `useMemo` holder is worse still
 * (the compiler treats its result as immutable). One stable `setState` is the
 * only thing that crosses the boundary.
 *
 * Which leaves one question — how does the closure know not to close while the
 * pointer is inside the card, given the card renders in a portal outside the
 * editor's DOM? It asks the DOM: when the close timer fires it checks whether
 * the card is `:hover`ed, and reschedules if so.
 */
export function createLinkHoverExtension(options: {
  getWikiLinks: () => WikiLinkResolutionMap;
  /** Whether any extension previews this link; only those open a card. */
  hasPreview: (link: WikiLinkInfo) => boolean;
  /** Stable setter — pass React's `setState`, not a fresh closure per render. */
  onChange: (target: LinkHoverTarget | null) => void;
  /** Pointer arriving on a link with the key already held. */
  openDelayMs?: number;
  /** The key going down while the pointer rests on a link. */
  holdDelayMs?: number;
  closeDelayMs?: number;
}): Extension {
  const openDelay = options.openDelayMs ?? 120;
  const holdDelay = options.holdDelayMs ?? 180;
  const closeDelay = options.closeDelayMs ?? 300;
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let current: HTMLElement | null = null;

  const clearOpenTimer = () => {
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
  };

  const clearTimers = () => {
    clearOpenTimer();
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const closeNow = () => {
    clearTimers();

    if (current) {
      current = null;
      options.onChange(null);
    }
  };

  const scheduleClose = () => {
    clearTimers();
    closeTimer = setTimeout(() => {
      closeTimer = null;

      // Still reading it — check again rather than pulling the card away.
      if (document.querySelector(`.${cardClass}:hover`)) {
        scheduleClose();
        return;
      }

      // Back on the link without an event to say so: a card that grows as its
      // content loads can pass under a resting pointer on its way to the
      // link's other side, which reads as leaving the editor.
      if (current?.isConnected && current.matches(":hover")) {
        return;
      }

      closeNow();
    }, closeDelay);
  };

  /** The link at `node`, if it is one a card can be shown for. */
  const previewableAt = (view: EditorView, node: EventTarget | null) => {
    const found = findLinkAtNode(view, node, options.getWikiLinks());
    return found && (found.url || options.hasPreview(found.link)) ? found : null;
  };

  const scheduleOpen = (target: LinkHoverTarget, delay: number) => {
    clearTimers();
    openTimer = setTimeout(() => {
      openTimer = null;
      // The link can be redrawn (or the pointer gone) while the timer ran.
      if (!target.anchor.isConnected || !target.anchor.matches(":hover")) return;
      current = target.anchor;
      options.onChange(target);
    }, delay);
  };

  // The key going down or up with the pointer already resting on a link. On
  // the window: the editor need not have focus to be pointed at.
  const modifierKeys = ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        window.addEventListener("keydown", this.onKeyDown);
        window.addEventListener("keyup", this.onKeyUp);
        window.addEventListener("blur", clearOpenTimer);
        window.addEventListener("pointerdown", this.onPointerDown, true);
      }
      // The link an open card points at can be redrawn under it (an edit, a
      // collaborator, a decoration change): a card without its link closes.
      update() {
        if (!current) return;
        this.view.requestMeasure({
          read: () => {
            if (current && !current.isConnected) closeNow();
          },
        });
      }
      onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Control" && event.key !== "Meta") {
          // A shortcut, not a request for a preview.
          if (!isModifierKey(event.key)) clearOpenTimer();
          // The card closes itself on Escape wherever the focus is; keep in step.
          if (event.key === "Escape") closeNow();
          return;
        }
        if (event.repeat && (openTimer || current)) return;
        const hovered = this.view.contentDOM.querySelectorAll(":hover");
        const target = previewableAt(this.view, hovered[hovered.length - 1] ?? null);
        if (!target || target.anchor === current) return;
        scheduleOpen(target, holdDelay);
      };
      onKeyUp = (event: KeyboardEvent) => {
        if (event.key === "Control" || event.key === "Meta") clearOpenTimer();
      };
      // A press anywhere but in the card closes it (the card does the same on
      // its side): without this a press outside the editor left `current` set,
      // and that link would not open a card again.
      onPointerDown = (event: PointerEvent) => {
        if (current && !(event.target instanceof Element && event.target.closest(`.${cardClass}`))) closeNow();
      };
      destroy() {
        window.removeEventListener("keydown", this.onKeyDown);
        window.removeEventListener("keyup", this.onKeyUp);
        window.removeEventListener("blur", clearOpenTimer);
        window.removeEventListener("pointerdown", this.onPointerDown, true);
        // A card left open would outlive the closure that can close it.
        closeNow();
      }
    },
  );

  return [
    modifierKeys,
    EditorView.domEventHandlers({
      pointerover(event, view) {
        // Touch has no hover: a tap would open a card the reader cannot dismiss
        // without following the link, so it stays a pointer-device affordance.
        if (event.pointerType !== "mouse") {
          return false;
        }

        const target = previewableAt(view, event.target);

        if (target && target.anchor === current) {
          clearTimers();
          return false;
        }

        if (target && (event.ctrlKey || event.metaKey)) {
          scheduleOpen(target, openDelay);
          return false;
        }

        clearOpenTimer();
        if (current && !closeTimer) {
          scheduleClose();
        }
        return false;
      },
      pointerleave(event) {
        if (event.pointerType === "mouse") {
          clearOpenTimer();
          if (current) scheduleClose();
        }
        return false;
      },
      // Following the link, or starting a selection on it.
      mousedown() {
        closeNow();
        return false;
      },
      // An edit under an open card invalidates what it is pointing at.
      keydown(event) {
        if (!isModifierKey(event.key)) closeNow();
        return false;
      },
    }),
    EditorView.domEventObservers({
      scroll() {
        closeNow();
      },
    }),
  ];
}

/**
 * A filter on the wiki-link completion opened at one `[[` (an extension's
 * `editor.openLinkCompletion({ filter })`, e.g. the dictionary's `/term`).
 *
 * Lives in editor state rather than in a React store because the editor builds
 * its extensions inside a `useMemo`, and a handler that mutates a memoized
 * object is something the React Compiler refuses to compile around. It is also
 * simply where this belongs: the narrowing is a property of one spot in the
 * document, and `mapPos` keeps it pinned there through edits.
 */
export type LinkCompletionScope = {
  markerFrom: number;
  filter: (link: WikiLinkInfo) => boolean;
};

const setLinkCompletionScope = StateEffect.define<LinkCompletionScope | null>();

export const linkCompletionScopeField = StateField.define<LinkCompletionScope | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setLinkCompletionScope)) {
        return effect.value;
      }
    }

    if (value === null) {
      return null;
    }

    // `TrackDel` returns null when the marker's own text was deleted, which is
    // exactly when the narrowing should stop applying.
    const markerFrom = transaction.changes.mapPos(value.markerFrom, -1, MapMode.TrackDel);
    return markerFrom === null ? null : { ...value, markerFrom };
  },
});

/**
 * Narrows the next wiki-link completion at `markerFrom` to links `filter`
 * accepts.
 *
 * Never cleared explicitly: a marker that no longer matches the open completion
 * region simply stops applying, and the next narrowing overwrites it.
 */
export function narrowLinkCompletion(
  view: Pick<EditorView, "dispatch">,
  scope: LinkCompletionScope,
) {
  view.dispatch({ effects: setLinkCompletionScope.of(scope) });
}

/** The completion filter for the `[[` at `markerFrom`, if one applies. */
export function linkCompletionFilterAt(
  state: EditorState,
  markerFrom: number,
): LinkCompletionScope["filter"] | null {
  const scope = state.field(linkCompletionScopeField, false) ?? null;
  return scope && scope.markerFrom === markerFrom ? scope.filter : null;
}
