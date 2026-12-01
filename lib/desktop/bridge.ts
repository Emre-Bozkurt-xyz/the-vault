/**
 * The ONLY module allowed to touch `window.__TAURI__` (plan §13 invariant).
 * Everything else in the app goes through these helpers, which are no-ops in a
 * browser. The web app has no `@tauri-apps/*` dependency; the shell injects
 * the global (`withGlobalTauri`).
 *
 * Error policy: desktop features are optional, so a rejected native call is
 * caught, logged with `console.warn` in development only, and resolves `null`,
 * the same value as "not in the shell". Callers handle one "no result" case.
 */

import { isDesktop } from "./detect";

type TauriUnlisten = () => void;

interface TauriGlobal {
  core: { invoke(command: string, args?: Record<string, unknown>): Promise<unknown> };
  event: {
    listen(
      event: string,
      handler: (event: { payload: unknown }) => void,
    ): Promise<TauriUnlisten>;
  };
}

export interface DesktopAppInfo {
  version: string;
  targetUrl: string;
  debug: boolean;
}

function tauri(): TauriGlobal | null {
  if (typeof window === "undefined" || !isDesktop()) return null;
  const candidate = (window as unknown as { __TAURI__?: Partial<TauriGlobal> }).__TAURI__;
  if (!candidate?.core || !candidate.event) return null;
  return candidate as TauriGlobal;
}

function warn(what: string, error: unknown) {
  if (process.env.NODE_ENV !== "production") {
    console.warn(`[desktop] ${what} failed`, error);
  }
}

export async function desktopInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const api = tauri();
  if (!api) return null;
  try {
    return (await api.core.invoke(command, args)) as T;
  } catch (error) {
    warn(`invoke "${command}"`, error);
    return null;
  }
}

/** Subscribes to a shell event. The returned unsubscribe is safe at any time. */
export function desktopListen<T = unknown>(
  event: string,
  handler: (payload: T) => void,
): () => void {
  const api = tauri();
  if (!api) return () => {};
  let cancelled = false;
  let unlisten: TauriUnlisten | null = null;
  api.event
    .listen(event, (e) => handler(e.payload as T))
    .then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    })
    .catch((error) => warn(`listen "${event}"`, error));
  return () => {
    cancelled = true;
    unlisten?.();
    unlisten = null;
  };
}

export function getDesktopAppInfo(): Promise<DesktopAppInfo | null> {
  return desktopInvoke<DesktopAppInfo>("app_info");
}
