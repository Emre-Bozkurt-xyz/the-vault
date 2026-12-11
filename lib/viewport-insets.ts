/**
 * What covers the bottom of the screen right now, for things fixed to it
 * (the toast, an extension's dock, a bottom sheet):
 *
 * - `keyboard`: px of the layout viewport hidden by the on-screen keyboard,
 *   from `window.visualViewport` (browsers overlay the keyboard on the page
 *   rather than shrinking it, so fixed elements must lift themselves).
 * - `bottomChrome`: px taken by the workspace shell's phone navigation, safe
 *   area included; 0 where there is none (wide screens, public pages).
 * - `visibleHeight` / `visibleTop`: the visual viewport's height and offset.
 *
 * The values are also written as CSS variables on `<html>` while anyone
 * listens: `--vault-keyboard-inset` and `--vault-bottom-chrome`. Client-only;
 * every function is a no-op on the server.
 */

export type ViewportInsets = {
  keyboard: number;
  bottomChrome: number;
  visibleHeight: number;
  visibleTop: number;
};

type VisualViewportLike = { height: number; offsetTop: number; scale: number };

const SERVER: ViewportInsets = { keyboard: 0, bottomChrome: 0, visibleHeight: 0, visibleTop: 0 };

/**
 * The keyboard's share of the layout viewport. A pinch-zoomed page also has a
 * small visual viewport; that is not a keyboard.
 */
export function keyboardInsetOf(innerHeight: number, viewport: VisualViewportLike | null | undefined): number {
  if (!viewport || viewport.scale > 1.01) return 0;
  const covered = Math.round(innerHeight - viewport.height - viewport.offsetTop);
  // A few px of rounding or a collapsing URL bar is not a keyboard.
  return covered > 40 ? covered : 0;
}

let snapshot: ViewportInsets = SERVER;
let bottomChrome = 0;
const listeners = new Set<() => void>();
let detach: (() => void) | null = null;

function measure(): ViewportInsets {
  const viewport = window.visualViewport;
  const next: ViewportInsets = {
    keyboard: keyboardInsetOf(window.innerHeight, viewport),
    bottomChrome,
    visibleHeight: Math.round(viewport?.height ?? window.innerHeight),
    visibleTop: Math.round(viewport?.offsetTop ?? 0),
  };
  return next;
}

function update() {
  const next = measure();
  if (
    next.keyboard === snapshot.keyboard &&
    next.bottomChrome === snapshot.bottomChrome &&
    next.visibleHeight === snapshot.visibleHeight &&
    next.visibleTop === snapshot.visibleTop
  ) {
    return;
  }
  snapshot = next;
  const root = document.documentElement.style;
  root.setProperty("--vault-keyboard-inset", `${next.keyboard}px`);
  root.setProperty("--vault-bottom-chrome", `${next.bottomChrome}px`);
  for (const listener of listeners) listener();
}

function start() {
  const viewport = window.visualViewport;
  const onChange = () => update();
  viewport?.addEventListener("resize", onChange);
  viewport?.addEventListener("scroll", onChange);
  window.addEventListener("resize", onChange);
  update();
  return () => {
    viewport?.removeEventListener("resize", onChange);
    viewport?.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
  };
}

/** Listens for changes; the first listener starts measuring, the last stops it. */
export function subscribeViewportInsets(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  listeners.add(listener);
  if (!detach) detach = start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detach) {
      detach();
      detach = null;
    }
  };
}

export function getViewportInsets(): ViewportInsets {
  return snapshot;
}

export function getServerViewportInsets(): ViewportInsets {
  return SERVER;
}

/**
 * Publishes the height of the shell's phone navigation (from its top edge to
 * the bottom of the layout viewport, so the safe area is included). Hidden
 * (wide screens) counts as 0. Returns a cleanup that resets it.
 */
export function observeBottomChrome(element: HTMLElement): () => void {
  if (typeof window === "undefined") return () => {};
  const read = () => {
    const rect = element.getBoundingClientRect();
    const height = rect.height > 0 ? Math.max(0, Math.round(window.innerHeight - rect.top)) : 0;
    if (height === bottomChrome) return;
    bottomChrome = height;
    document.documentElement.style.setProperty("--vault-bottom-chrome", `${height}px`);
    update();
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
  observer?.observe(element);
  window.addEventListener("resize", read);
  read();
  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", read);
    bottomChrome = 0;
    document.documentElement.style.removeProperty("--vault-bottom-chrome");
    update();
  };
}

/**
 * Height of the extension dock showing now (0 when none), so the toast can
 * sit above it: written as `--vault-dock-height` on `<html>`.
 */
export function setDockHeight(height: number): void {
  if (typeof document === "undefined") return;
  if (height > 0) document.documentElement.style.setProperty("--vault-dock-height", `${Math.round(height)}px`);
  else document.documentElement.style.removeProperty("--vault-dock-height");
}
