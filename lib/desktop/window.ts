/**
 * Window controls for the frameless desktop shell (docs/27_DESKTOP_APP_PLAN.md
 * D4, §6): typed wrappers over the shell's native commands plus a tiny store
 * for the window state, shaped for `useSyncExternalStore`.
 *
 * Everything is a no-op in a normal browser (the bridge resolves `null`), and
 * the server snapshot is "not maximized, focused" so SSR and hydration agree.
 */

import { desktopInvoke, desktopListen } from "./bridge";

export interface WindowState {
  maximized: boolean;
  focused: boolean;
  fullscreen: boolean;
}

export const DEFAULT_WINDOW_STATE: WindowState = Object.freeze({
  maximized: false,
  focused: true,
  fullscreen: false,
});

export const WINDOW_STATE_EVENT = "window-state";

/** How long the pointer rests on the maximize button before the snap flyout. */
export const SNAP_LAYOUTS_DELAY_MS = 500;

/**
 * Snap layouts on hover is opt-in (Settings → Desktop app): asking Windows for
 * its snap flyout from a web-drawn button works through a Win+Z keystroke, and
 * the flyout then stays open until dismissed, unlike the native one. A
 * per-viewer preference in this browser profile, off by default.
 */
export const SNAP_ON_HOVER_STORAGE_KEY = "vault:desktop-snap-hover";

const SNAP_PREF_EVENT = "vault:desktop-snap-pref";

export function snapLayoutsOnHoverEnabled(): boolean {
  try {
    return window.localStorage.getItem(SNAP_ON_HOVER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Turns the opt-in on ("1") or off (key removed) and tells subscribers. */
export function setSnapLayoutsOnHover(value: boolean): void {
  try {
    if (value) window.localStorage.setItem(SNAP_ON_HOVER_STORAGE_KEY, "1");
    else window.localStorage.removeItem(SNAP_ON_HOVER_STORAGE_KEY);
  } catch {
    // Storage blocked: the preference just is not remembered.
  }
  window.dispatchEvent(new Event(SNAP_PREF_EVENT));
}

/** For `useSyncExternalStore`, with `snapLayoutsOnHoverEnabled` as the snapshot. */
export function subscribeSnapLayoutsOnHover(onChange: () => void): () => void {
  window.addEventListener(SNAP_PREF_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SNAP_PREF_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export const getServerSnapLayoutsOnHover = () => false;

export const minimizeWindow = () => desktopInvoke<void>("window_minimize");
export const toggleMaximizeWindow = () => desktopInvoke<void>("window_toggle_maximize");
export const closeWindow = () => desktopInvoke<void>("window_close");
export const showSnapLayouts = () => desktopInvoke<void>("window_snap_layouts");
export const fetchWindowState = () => desktopInvoke<Partial<WindowState>>("window_state");

/**
 * Tells the shell the page's background (`#rrggbb`), which it paints into the
 * 1px strip a maximized window leaves for an auto-hidden taskbar. Shells
 * before 0.1.2 lack the command; the bridge swallows that.
 */
export const setWindowFrameColor = (color: string) =>
  desktopInvoke<void>("window_set_frame_color", { color });

/** A computed `rgb()`/`rgba()` colour as `#rrggbb`; null when transparent or unreadable. */
export function cssColorToHex(value: string): string | null {
  const match = /^rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value.trim());
  if (!match) return null;
  const alpha = match[4];
  if (alpha !== undefined && (alpha.endsWith("%") ? parseFloat(alpha) / 100 : parseFloat(alpha)) < 1) return null;
  const channels = match.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return null;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function normalize(value: Partial<WindowState> | null | undefined): WindowState {
  return {
    maximized: value?.maximized === true,
    focused: value?.focused !== false,
    fullscreen: value?.fullscreen === true,
  };
}

function same(a: WindowState, b: WindowState) {
  return (
    a.maximized === b.maximized &&
    a.focused === b.focused &&
    a.fullscreen === b.fullscreen
  );
}

let current: WindowState = DEFAULT_WINDOW_STATE;
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;
// Bumped on every teardown so a late `window_state` reply cannot overwrite a
// newer event or land after the last subscriber left.
let generation = 0;

function publish(next: WindowState) {
  if (same(current, next)) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

function start() {
  const mine = ++generation;
  let sawEvent = false;
  stopListening = desktopListen<Partial<WindowState>>(WINDOW_STATE_EVENT, (payload) => {
    sawEvent = true;
    publish(normalize(payload));
  });
  void fetchWindowState().then((state) => {
    // `null`: not in the shell (or the call failed); keep the default.
    if (state && mine === generation && !sawEvent) publish(normalize(state));
  });
}

function stop() {
  generation += 1;
  stopListening?.();
  stopListening = null;
  current = DEFAULT_WINDOW_STATE;
}

export function subscribeWindowState(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

export function getWindowState(): WindowState {
  return current;
}

export function getServerWindowState(): WindowState {
  return DEFAULT_WINDOW_STATE;
}
