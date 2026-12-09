"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useKeybindings } from "@/components/shortcuts/KeybindingsProvider";
import {
  cachedTabPreview,
  loadTabPreviews,
  markTabPreviewStale,
} from "@/components/workspace/tab-previews";
import { subscribeToWorkspaceDocumentChanges } from "@/components/workspace/workspace-events";
import { cn } from "@/lib/utils";
import {
  holdModifiersFor,
  holdReleased,
  initialSwitcherIndex,
  stepSwitcherIndex,
  switcherKeyAction,
  tabPreviewKey,
  type HoldModifiers,
  type SwitchDirection,
} from "@/lib/tab-switcher";
import { wikiDocKey } from "@/lib/wiki-links";

/**
 * Ctrl+Tab in most-recently-used order, like Alt+Tab (decided 2026-12-08).
 *
 * A quick press (Tab, then the modifier released) switches straight to the
 * previous tab and draws nothing. Holding the modifier for `showDelayMs` shows
 * the recent tabs as cards with the previous one highlighted; while it stays
 * down, Tab / Shift+Tab and the arrows move, the mouse highlights and a click
 * switches, releasing the modifier switches to the highlighted tab, and
 * Escape, a press outside or the window losing focus cancel.
 *
 * The session's listeners are attached the moment the chord fires (not in an
 * effect), so a modifier released within the same frame is still seen. They
 * listen in the capture phase on `window`, ahead of the editor, so Tab moves
 * the highlight instead of indenting.
 */
const showDelayMs = 200;

/**
 * Where the pointer last was, so a card can tell a real move over it from the
 * pointermove a browser fires when the card appears under a resting pointer
 * (same position). `movementX/Y` cannot tell: synthetic moves report 0.
 */
let lastPointer: { x: number; y: number } | null = null;

function pointerMoved(event: { clientX: number; clientY: number }) {
  const moved = !lastPointer || lastPointer.x !== event.clientX || lastPointer.y !== event.clientY;
  lastPointer = { x: event.clientX, y: event.clientY };
  return moved;
}

if (typeof window !== "undefined") {
  window.addEventListener(
    "pointermove",
    (event) => {
      lastPointer = { x: event.clientX, y: event.clientY };
    },
    { passive: true },
  );
}

export type TabSwitcherView = {
  hrefs: string[];
  index: number;
  visible: boolean;
  /** The modifier being held, for the hint line ("Ctrl"). */
  holdLabel: string;
};

type Session = {
  hrefs: string[];
  index: number;
  teardown: () => void;
};

export function useTabSwitcher(onCommit: (href: string) => void) {
  const { bindings, isMac } = useKeybindings();
  const forward = bindings["global.switchRecentTab"] ?? null;
  const back = bindings["global.switchRecentTabBack"] ?? null;
  const [view, setView] = useState<TabSwitcherView | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const latestRef = useRef({ onCommit, forward, back, isMac });
  useEffect(() => {
    latestRef.current = { onCommit, forward, back, isMac };
  });

  const finish = useCallback((commit: boolean, index?: number) => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    session.teardown();
    setView(null);
    const target = session.hrefs[index ?? session.index];
    if (commit && target) latestRef.current.onCommit(target);
  }, []);

  const highlight = useCallback((index: number) => {
    const session = sessionRef.current;
    if (!session || index < 0 || index >= session.hrefs.length) return;
    session.index = index;
    setView((current) => (current ? { ...current, index } : current));
  }, []);

  const move = useCallback(
    (delta: number) => {
      const session = sessionRef.current;
      if (!session) return;
      highlight(stepSwitcherIndex(session.index, delta, session.hrefs.length));
    },
    [highlight],
  );

  /** `hrefs`: the open tabs in switcher order, the current one first. */
  const start = useCallback(
    (hrefs: string[], direction: SwitchDirection) => {
      if (sessionRef.current) {
        move(direction);
        return;
      }
      if (hrefs.length < 2) return;
      const { forward, back, isMac } = latestRef.current;
      const index = initialSwitcherIndex(hrefs.length, direction);
      const hold = holdModifiersFor(direction === 1 ? forward : back, isMac);
      if (!hold) {
        // A chord with nothing to hold (a bare F-key) switches at once.
        latestRef.current.onCommit(hrefs[index]!);
        return;
      }

      const onKeyDown = (event: KeyboardEvent) => {
        // The modifier came up without a keyup reaching us: switch, then let
        // this key do its own job.
        if (holdReleased(event, hold)) {
          finish(true);
          return;
        }
        const action = switcherKeyAction(event, latestRef.current);
        if (action === "ignore") return;
        if (action === "dismiss") {
          finish(false);
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (action === "next") move(1);
        else if (action === "prev") move(-1);
        else finish(action === "commit");
      };
      const onKeyUp = (event: KeyboardEvent) => {
        if (holdReleased(event, hold)) finish(true);
      };
      const onBlur = () => finish(false);
      const onVisibility = () => {
        if (document.visibilityState === "hidden") finish(false);
      };
      const onPointerDown = (event: PointerEvent) => {
        const inside =
          event.target instanceof Element && event.target.closest("[data-tab-switcher]");
        if (!inside) finish(false);
      };
      const timer = window.setTimeout(() => {
        setView((current) => (current ? { ...current, visible: true } : current));
      }, showDelayMs);

      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("keyup", onKeyUp, true);
      window.addEventListener("blur", onBlur);
      window.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("visibilitychange", onVisibility);
      sessionRef.current = {
        hrefs,
        index,
        teardown: () => {
          window.clearTimeout(timer);
          window.removeEventListener("keydown", onKeyDown, true);
          window.removeEventListener("keyup", onKeyUp, true);
          window.removeEventListener("blur", onBlur);
          window.removeEventListener("pointerdown", onPointerDown, true);
          document.removeEventListener("visibilitychange", onVisibility);
        },
      };
      setView({ hrefs, index, visible: false, holdLabel: holdLabel(hold, isMac) });
    },
    [finish, move],
  );

  useEffect(() => {
    return () => {
      const session = sessionRef.current;
      sessionRef.current = null;
      session?.teardown();
    };
  }, []);

  const pick = useCallback((index: number) => finish(true, index), [finish]);

  return { view, start, highlight, pick };
}

function holdLabel(hold: HoldModifiers, isMac: boolean) {
  if (hold.ctrl) return isMac ? "⌃" : "Ctrl";
  if (hold.meta) return isMac ? "⌘" : "Win";
  return isMac ? "⌥" : "Alt";
}

export type TabSwitcherItem = {
  href: string;
  title: string;
  /** The folder holding a document, for telling same-named tabs apart. */
  folderPath?: string;
  icon: ReactNode;
};

/** The switcher's cards. Renders nothing until the hold delay has passed. */
export function TabSwitcherOverlay({
  view,
  items,
  onHighlight,
  onPick,
}: {
  view: TabSwitcherView | null;
  /** One per `view.hrefs`, in the same order. */
  items: TabSwitcherItem[];
  onHighlight: (index: number) => void;
  onPick: (index: number) => void;
}) {
  const visible = view?.visible ?? false;
  const hrefs = view?.hrefs;
  // Bumped when previews arrive, to redraw from the module cache.
  const [, setPreviewVersion] = useState(0);

  useEffect(() => {
    if (!visible || !hrefs) return;
    let cancelled = false;
    const keys = hrefs.map(tabPreviewKey).filter((key): key is string => key !== null);
    void loadTabPreviews(keys).then(() => {
      if (!cancelled) setPreviewVersion((version) => version + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, hrefs]);

  // An edited document's card reads it again next time.
  useEffect(() => {
    return subscribeToWorkspaceDocumentChanges(({ id }) => markTabPreviewStale(wikiDocKey(id)));
  }, []);

  if (!view || !visible || typeof document === "undefined") return null;
  const selected = items[view.index];

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-90 flex items-start justify-center px-4 pt-[14vh]">
      <div
        data-tab-switcher
        role="dialog"
        aria-label="Switch tab"
        className="pointer-events-auto w-[min(54rem,100%)] rounded-xl border border-border/70 bg-popover p-2 text-popover-foreground shadow-[0_24px_70px_-20px_rgb(0_0_0/0.45)] duration-100 animate-in fade-in-0 zoom-in-95 motion-reduce:animate-none"
      >
        <div
          role="listbox"
          aria-label="Recent tabs"
          aria-activedescendant={selected ? switcherOptionId(view.index) : undefined}
          className="grid max-h-[60vh] grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-1.5 overflow-y-auto p-1"
        >
          {items.map((item, index) => (
            <TabSwitcherCard
              key={item.href}
              id={switcherOptionId(index)}
              item={item}
              selected={index === view.index}
              current={index === 0}
              onHighlight={() => onHighlight(index)}
              onPick={() => onPick(index)}
            />
          ))}
        </div>
        <p className="px-2 pt-1.5 pb-0.5 text-[0.7rem] text-muted-foreground">
          Tab or the arrow keys to move, release {view.holdLabel} to switch, Esc to cancel
        </p>
        <p className="sr-only" role="status" aria-live="polite">
          {selected ? `${selected.title}, ${view.index + 1} of ${items.length}` : ""}
        </p>
      </div>
    </div>,
    document.body,
  );
}

function switcherOptionId(index: number) {
  return `vault-tab-switcher-option-${index}`;
}

function TabSwitcherCard({
  id,
  item,
  selected,
  current,
  onHighlight,
  onPick,
}: {
  id: string;
  item: TabSwitcherItem;
  selected: boolean;
  current: boolean;
  onHighlight: () => void;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const key = tabPreviewKey(item.href);
  const preview = key ? cachedTabPreview(key) : null;
  const lines = preview?.lines ?? [];

  return (
    <button
      ref={ref}
      id={id}
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      data-tab-switcher-item
      data-href={item.href}
      // Keep focus (and the caret) where it was: the switcher is driven from
      // the keyboard and closes before anything else needs focus.
      onMouseDown={(event) => event.preventDefault()}
      // Only a real move highlights, not the card appearing under a resting
      // pointer.
      onPointerMove={(event) => {
        if (pointerMoved(event) && !selected) onHighlight();
      }}
      onClick={onPick}
      className={cn(
        "flex h-36 min-w-0 flex-col gap-1 overflow-hidden rounded-lg border px-3 py-2.5 text-left outline-none transition-colors",
        selected
          ? "border-primary/60 bg-accent text-accent-foreground ring-2 ring-primary/25"
          : "border-border/60 bg-card text-card-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          {item.icon}
        </span>
        <span className="min-w-0 truncate">{item.title}</span>
        {current ? (
          <span className="ml-auto shrink-0 rounded-sm bg-muted px-1.5 py-px text-[0.65rem] font-normal text-muted-foreground">
            Current
          </span>
        ) : null}
      </span>
      {item.folderPath ? (
        <span className="truncate text-xs text-muted-foreground">{item.folderPath}</span>
      ) : null}
      {key ? (
        <span className="mt-1 line-clamp-4 text-xs leading-relaxed whitespace-pre-line text-muted-foreground">
          {/* Nothing while loading or unavailable; the title and path stand alone. */}
          {!preview ? "" : lines.length > 0 ? lines.join("\n") : "Nothing written here yet."}
        </span>
      ) : null}
    </button>
  );
}
