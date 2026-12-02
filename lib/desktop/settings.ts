/**
 * Desktop-local settings (docs/27_DESKTOP_APP_PLAN.md §8): close to tray,
 * launch at login and the quick-capture hotkey. They live in the shell, not in
 * the user's account, so they are read and written through the bridge.
 *
 * `useSyncExternalStore` shape: the store loads `settings_get` once when the
 * first subscriber arrives (the settings page opening), follows `settings_set`
 * results and the shell's `settings-changed` event (the tray's checkbox), and
 * forgets everything when the last subscriber leaves so the next open reloads.
 */

import { desktopInvoke, desktopListen } from "./bridge";

export interface DesktopSettings {
  closeToTray: boolean;
  launchAtLogin: boolean;
  /** An accelerator such as "Ctrl+Alt+Space"; null = the hotkey is off. */
  captureShortcut: string | null;
  /** Why the shell could not register the hotkey (it is then inactive). */
  captureShortcutError: string | null;
}

export type DesktopSettingsPatch = Partial<
  Pick<DesktopSettings, "closeToTray" | "launchAtLogin" | "captureShortcut">
>;

export const SETTINGS_CHANGED_EVENT = "settings-changed";

export function normalizeDesktopSettings(value: unknown): DesktopSettings | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<Record<keyof DesktopSettings, unknown>>;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  return {
    closeToTray: raw.closeToTray === true,
    launchAtLogin: raw.launchAtLogin === true,
    captureShortcut: text(raw.captureShortcut),
    captureShortcutError: text(raw.captureShortcutError),
  };
}

export async function fetchDesktopSettings(): Promise<DesktopSettings | null> {
  return normalizeDesktopSettings(await desktopInvoke<unknown>("settings_get"));
}

/** Saves a partial change; resolves the new full settings, or null on failure. */
export async function saveDesktopSettings(
  patch: DesktopSettingsPatch,
): Promise<DesktopSettings | null> {
  const next = normalizeDesktopSettings(await desktopInvoke<unknown>("settings_set", { patch }));
  if (next) publish({ status: "ready", settings: next });
  return next;
}

export type DesktopSettingsState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; settings: DesktopSettings };

const LOADING: DesktopSettingsState = Object.freeze({ status: "loading" });
const UNAVAILABLE: DesktopSettingsState = Object.freeze({ status: "unavailable" });

let current: DesktopSettingsState = LOADING;
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;
// Bumped on every teardown so a late `settings_get` reply cannot land after
// the last subscriber left.
let generation = 0;

function publish(next: DesktopSettingsState) {
  current = next;
  for (const listener of [...listeners]) listener();
}

function start() {
  const mine = ++generation;
  stopListening = desktopListen<unknown>(SETTINGS_CHANGED_EVENT, (payload) => {
    const settings = normalizeDesktopSettings(payload);
    if (settings) publish({ status: "ready", settings });
  });
  void fetchDesktopSettings().then((settings) => {
    if (mine !== generation) return;
    // An event or a save that landed first is newer than this reply.
    if (current.status === "ready") return;
    publish(settings ? { status: "ready", settings } : UNAVAILABLE);
  });
}

function stop() {
  generation += 1;
  stopListening?.();
  stopListening = null;
  current = LOADING;
}

export function subscribeDesktopSettings(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

export const getDesktopSettingsState = () => current;
export const getServerDesktopSettingsState = () => LOADING;

// ---- Capture shortcut recording ------------------------------------------

export type KeyEventLike = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
> & { code?: string };

const NAMED_KEYS: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

function mainKey(event: KeyEventLike): string | null {
  // `code` is layout- and Shift-independent (Shift+1 stays "1"); `key` is the
  // fallback for events that carry none.
  const code = event.code ?? "";
  const fromCode = /^Key([A-Z])$/.exec(code) ?? /^Digit([0-9])$/.exec(code);
  if (fromCode) return fromCode[1]!;

  const key = event.key;
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  const fn = /^F([1-9]|1[0-9]|2[0-4])$/.exec(key);
  if (fn) return `F${fn[1]}`;
  return NAMED_KEYS[key] ?? null;
}

/**
 * Turns a keydown into the accelerator string the shell registers
 * ("Ctrl+Alt+K"): modifiers in the fixed order Ctrl, Alt, Shift, Super, then
 * one key. Null for a modifier on its own, a combination without any modifier,
 * and keys the shell does not accept (Escape, punctuation, media keys).
 */
export function acceleratorFromKeyEvent(event: KeyEventLike): string | null {
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("Ctrl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  if (event.metaKey) modifiers.push("Super");
  if (modifiers.length === 0) return null;
  const key = mainKey(event);
  return key ? [...modifiers, key].join("+") : null;
}

/** "Ctrl+Alt+Space" -> ["Ctrl", "Alt", "Space"], for drawing key caps. */
export function acceleratorParts(accelerator: string): string[] {
  return accelerator.split("+").filter(Boolean);
}
