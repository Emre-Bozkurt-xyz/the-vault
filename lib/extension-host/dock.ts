/**
 * The extension dock slot (`docs/33_KITCHEN_POLISH_PLAN.md` §7 item 4): a
 * block may keep one bar fixed to the bottom of the screen while the block is
 * on screen. Many blocks may ask; one dock shows at a time, the one whose
 * block is nearest the middle of the screen (or the one being typed in).
 *
 * This module decides which dock shows and where (`left`/`width` follow the
 * block's column, `bottom` clears the phone navigation and the on-screen
 * keyboard). `ExtensionDock` (components/extensions) renders it.
 */
import {
  getViewportInsets,
  setDockHeight,
  subscribeViewportInsets,
} from "@/lib/viewport-insets";

/** A vertical span in viewport px. */
export type DockBand = { top: number; bottom: number };

export type DockPlacement = { left: number; width: number; bottom: number };

/** How much of a block must be above the dock zone, and below the top, to get the dock. */
const ENTER_ABOVE_DOCK = 96;
const LEAVE_BELOW_TOP = 48;

/** Whether enough of a block is on screen to give it the dock. */
export function isDockable(anchor: DockBand, view: DockBand): boolean {
  return anchor.top < view.bottom - ENTER_ABOVE_DOCK && anchor.bottom > view.top + LEAVE_BELOW_TOP;
}

/**
 * Which dock shows: one being typed in keeps it; otherwise the dockable block
 * nearest the middle of the view (distance 0 when the middle is inside it),
 * the earliest registered on a tie. Null when none is dockable.
 */
export function pickDock(
  candidates: ReadonlyArray<{ id: number; band: DockBand; focused: boolean }>,
  view: DockBand,
): number | null {
  const focused = candidates.find((candidate) => candidate.focused);
  if (focused) return focused.id;
  const middle = (view.top + view.bottom) / 2;
  let best: { id: number; distance: number } | null = null;
  for (const candidate of candidates) {
    if (!isDockable(candidate.band, view)) continue;
    const { top, bottom } = candidate.band;
    const distance = middle < top ? top - middle : middle > bottom ? middle - bottom : 0;
    if (!best || distance < best.distance) best = { id: candidate.id, distance };
  }
  return best?.id ?? null;
}

type Registration = {
  id: number;
  anchor: () => HTMLElement | null;
  frame: () => HTMLElement | null;
  onPlace: (placement: DockPlacement | null) => void;
  placement: DockPlacement | null;
  height: number;
};

const registrations = new Map<number, Registration>();
let nextId = 1;
let activeId: number | null = null;
let frame: number | null = null;
let stop: (() => void) | null = null;
let observer: IntersectionObserver | null = null;
let resizes: ResizeObserver | null = null;

function samePlacement(a: DockPlacement | null, b: DockPlacement | null): boolean {
  return a === b || (a !== null && b !== null && a.left === b.left && a.width === b.width && a.bottom === b.bottom);
}

function refresh() {
  frame = null;
  const insets = getViewportInsets();
  const bottom = Math.max(insets.keyboard, insets.bottomChrome);
  const view: DockBand = { top: insets.visibleTop, bottom: window.innerHeight - bottom };
  const focusedElement = document.activeElement;

  const candidates: Array<{ id: number; band: DockBand; focused: boolean }> = [];
  const rects = new Map<number, DOMRect>();
  for (const entry of registrations.values()) {
    const anchor = entry.anchor();
    if (!anchor || !anchor.isConnected) continue;
    const rect = anchor.getBoundingClientRect();
    rects.set(entry.id, rect);
    const dock = entry.frame();
    candidates.push({
      id: entry.id,
      band: { top: rect.top, bottom: rect.bottom },
      focused: Boolean(dock && focusedElement && dock.contains(focusedElement)),
    });
  }

  activeId = pickDock(candidates, view);
  for (const entry of registrations.values()) {
    const rect = entry.id === activeId ? rects.get(entry.id) : undefined;
    const placement = rect
      ? { left: Math.round(rect.left), width: Math.round(rect.width), bottom: Math.round(bottom) }
      : null;
    if (samePlacement(placement, entry.placement)) continue;
    entry.placement = placement;
    entry.onPlace(placement);
  }
  const active = activeId === null ? undefined : registrations.get(activeId);
  setDockHeight(active?.placement ? active.height : 0);
}

let room = 0;

/**
 * Scroll room at the end of the workspace pane (`--vault-dock-room`), so a
 * block's last rows can scroll clear of its dock. The tallest dock's height,
 * kept while any dock is registered, so it never makes the page jump.
 */
function updateRoom() {
  let next = 0;
  for (const entry of registrations.values()) next = Math.max(next, entry.height);
  if (next === room) return;
  room = next;
  if (room > 0) document.documentElement.style.setProperty("--vault-dock-room", `${room}px`);
  else document.documentElement.style.removeProperty("--vault-dock-room");
}

function schedule() {
  if (frame !== null || typeof window === "undefined") return;
  frame = window.requestAnimationFrame(refresh);
}

function start() {
  const onScroll = () => schedule();
  // Capture sees the scrolling of any element (the workspace scrolls `<main>`).
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onScroll);
  document.addEventListener("focusin", onScroll);
  document.addEventListener("focusout", onScroll);
  const unsubscribe = subscribeViewportInsets(onScroll);
  observer =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver(onScroll, { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
  resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
  return () => {
    document.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onScroll);
    document.removeEventListener("focusin", onScroll);
    document.removeEventListener("focusout", onScroll);
    unsubscribe();
    observer?.disconnect();
    resizes?.disconnect();
    observer = null;
    resizes = null;
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    setDockHeight(0);
  };
}

export type DockHandle = {
  /** The dock's rendered height, once it shows (for the toast and the block's spacer). */
  reportHeight: (height: number) => void;
  /** Watches the anchor again after it changed (a remount). */
  observe: (anchor: HTMLElement) => void;
  unregister: () => void;
};

/**
 * Registers one block's dock. `onPlace` receives where to draw it, or null
 * when another dock (or none) should show.
 */
export function registerDock(options: {
  anchor: () => HTMLElement | null;
  frame: () => HTMLElement | null;
  onPlace: (placement: DockPlacement | null) => void;
}): DockHandle {
  if (typeof window === "undefined") {
    return { reportHeight: () => {}, observe: () => {}, unregister: () => {} };
  }
  const id = nextId++;
  const entry: Registration = { id, ...options, placement: null, height: 0 };
  registrations.set(id, entry);
  if (!stop) stop = start();
  let observed: HTMLElement | null = null;
  const observe = (anchor: HTMLElement) => {
    if (observed === anchor) return;
    if (observed) {
      observer?.unobserve(observed);
      resizes?.unobserve(observed);
    }
    observed = anchor;
    observer?.observe(anchor);
    resizes?.observe(anchor);
    schedule();
  };
  const anchor = options.anchor();
  if (anchor) observe(anchor);
  schedule();

  return {
    reportHeight(height) {
      if (entry.height === height) return;
      entry.height = height;
      if (activeId === id) setDockHeight(height);
      updateRoom();
    },
    observe,
    unregister() {
      if (observed) {
        observer?.unobserve(observed);
        resizes?.unobserve(observed);
      }
      registrations.delete(id);
      if (activeId === id) activeId = null;
      updateRoom();
      if (registrations.size === 0 && stop) {
        stop();
        stop = null;
      } else {
        schedule();
      }
    },
  };
}
