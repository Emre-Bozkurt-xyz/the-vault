import { devices, type BrowserContext, type Page } from "@playwright/test";

/**
 * Makes a page look like the Windows desktop shell (docs/27_DESKTOP_APP_PLAN.md):
 * the ` VaultDesktop/<version>` User-Agent suffix, `data-desktop` on `<html>`
 * before any page script runs, and a stub `window.__TAURI__` that records
 * every `invoke`, answers `window_state`, and lets a test emit `window-state`.
 */
export const DESKTOP_VERSION = "0.1.0";

/** For `test.use({ userAgent })`. */
export const desktopUserAgent = `${devices["Desktop Chrome"].userAgent} VaultDesktop/${DESKTOP_VERSION}`;

export type WindowState = { maximized: boolean; focused: boolean; fullscreen: boolean };
export type RecordedCall = { command: string; at: number };

type Stub = { calls: RecordedCall[]; emit(payload: unknown): void };

export async function installDesktopShell(context: BrowserContext, version = DESKTOP_VERSION) {
  await context.addInitScript((desktopVersion) => {
    const set = () => document.documentElement.setAttribute("data-desktop", desktopVersion);
    if (document.documentElement) {
      set();
    } else {
      // Init scripts run before <html> exists; a mutation observer callback is
      // a microtask, so the attribute lands before the parser runs any script.
      const observer = new MutationObserver(() => {
        if (document.documentElement) {
          observer.disconnect();
          set();
        }
      });
      observer.observe(document, { childList: true });
    }

    const state = { maximized: false, focused: true, fullscreen: false };
    const handlers: Record<string, Array<(event: { payload: unknown }) => void>> = {};
    const calls: Array<{ command: string; at: number }> = [];
    const target = window as unknown as Record<string, unknown>;
    target.__desktopStub = {
      calls,
      emit(payload: Partial<typeof state>) {
        Object.assign(state, payload);
        for (const handler of handlers["window-state"] ?? []) handler({ payload: { ...state } });
      },
    };
    target.__TAURI__ = {
      core: {
        invoke(command: string) {
          calls.push({ command, at: performance.now() });
          return Promise.resolve(command === "window_state" ? { ...state } : undefined);
        },
      },
      event: {
        listen(name: string, handler: (event: { payload: unknown }) => void) {
          (handlers[name] ??= []).push(handler);
          return Promise.resolve(() => {
            handlers[name] = (handlers[name] ?? []).filter((h) => h !== handler);
          });
        },
      },
    };
  }, version);
}

const stub = (page: Page) => page.evaluate(() => (window as unknown as { __desktopStub: Stub }).__desktopStub.calls.slice());

/** Commands invoked so far (never `window_state`), optionally only one name. */
export async function recordedCommands(page: Page, command?: string) {
  const names = (await stub(page)).map((call) => call.command).filter((name) => name !== "window_state");
  return command ? names.filter((name) => name === command) : names;
}

export function clearRecordedCalls(page: Page) {
  return page.evaluate(() => {
    (window as unknown as { __desktopStub: Stub }).__desktopStub.calls.length = 0;
  });
}

export function emitWindowState(page: Page, payload: Partial<WindowState>) {
  return page.evaluate(
    (value) => (window as unknown as { __desktopStub: Stub }).__desktopStub.emit(value),
    payload,
  );
}
