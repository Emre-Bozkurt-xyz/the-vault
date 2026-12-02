import { devices, type BrowserContext, type Page } from "@playwright/test";

/**
 * Makes a page look like the Windows desktop shell (docs/27_DESKTOP_APP_PLAN.md):
 * the ` VaultDesktop/<version>` User-Agent suffix, `data-desktop` on `<html>`
 * before any page script runs, and a stub `window.__TAURI__` that records
 * every `invoke` (with its arguments), answers `window_state`, `app_info`,
 * `settings_get` / `settings_set` (the stub holds the settings and returns the
 * merged result, like the shell) and `update_check`, and lets a test emit any
 * shell event (`window-state`, `settings-changed`, `capture-shown`,
 * `download-finished`, `update-available`, ...).
 */
export const DESKTOP_VERSION = "0.1.0";

/** For `test.use({ userAgent })`. */
export const desktopUserAgent = `${devices["Desktop Chrome"].userAgent} VaultDesktop/${DESKTOP_VERSION}`;

export type WindowState = { maximized: boolean; focused: boolean; fullscreen: boolean };
export type RecordedCall = { command: string; at: number; args?: Record<string, unknown> };

export type StubSettings = {
  closeToTray: boolean;
  launchAtLogin: boolean;
  captureShortcut: string | null;
  captureShortcutError: string | null;
};
export type StubUpdateCheck = {
  available: boolean;
  version: string | null;
  notes: string | null;
  error: string | null;
};

export type DesktopShellOptions = {
  settings?: Partial<StubSettings>;
  update?: Partial<StubUpdateCheck>;
  /** An older shell: `settings_get` answers nothing. */
  legacySettings?: boolean;
};

type Stub = {
  calls: RecordedCall[];
  emit(payload: unknown): void;
  emitEvent(name: string, payload?: unknown): void;
  listenerCount(name: string): number;
  settings: StubSettings;
  update: StubUpdateCheck;
};

export async function installDesktopShell(
  context: BrowserContext,
  version = DESKTOP_VERSION,
  options: DesktopShellOptions = {},
) {
  await context.addInitScript(
    ({ desktopVersion, opts }) => {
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
      const calls: Array<{ command: string; at: number; args?: Record<string, unknown> }> = [];
      const settings = {
        closeToTray: true,
        launchAtLogin: false,
        captureShortcut: "Ctrl+Alt+Space" as string | null,
        captureShortcutError: null as string | null,
        ...opts.settings,
      };
      const update = {
        available: false,
        version: null as string | null,
        notes: null as string | null,
        error: null as string | null,
        ...opts.update,
      };
      const emitEvent = (name: string, payload?: unknown) => {
        for (const handler of [...(handlers[name] ?? [])]) handler({ payload });
      };
      const target = window as unknown as Record<string, unknown>;
      target.__desktopStub = {
        calls,
        settings,
        update,
        emitEvent,
        listenerCount: (name: string) => (handlers[name] ?? []).length,
        emit(payload: Partial<typeof state>) {
          Object.assign(state, payload);
          emitEvent("window-state", { ...state });
        },
      };
      target.__TAURI__ = {
        core: {
          invoke(command: string, args?: Record<string, unknown>) {
            calls.push({ command, at: performance.now(), args });
            switch (command) {
              case "window_state":
                return Promise.resolve({ ...state });
              case "app_info":
                return Promise.resolve({ version: desktopVersion, targetUrl: location.origin, debug: true });
              case "settings_get":
                return Promise.resolve(opts.legacySettings ? undefined : { ...settings });
              case "settings_set":
                Object.assign(settings, (args as { patch?: object } | undefined)?.patch);
                return Promise.resolve({ ...settings });
              case "update_check":
                return new Promise((resolve) => setTimeout(() => resolve({ ...update }), 150));
              default:
                return Promise.resolve(undefined);
            }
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
    },
    { desktopVersion: version, opts: options },
  );
}

const stub = (page: Page) =>
  page.evaluate(() => (window as unknown as { __desktopStub: Stub }).__desktopStub.calls.slice());

/** Commands invoked so far (never `window_state`), optionally only one name. */
export async function recordedCommands(page: Page, command?: string) {
  const names = (await stub(page)).map((call) => call.command).filter((name) => name !== "window_state");
  return command ? names.filter((name) => name === command) : names;
}

/** The recorded calls of one command, with their arguments. */
export async function recordedCalls(page: Page, command: string) {
  return (await stub(page)).filter((call) => call.command === command);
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

/**
 * Makes the stub shell emit an event to the page, as the real shell would.
 * Waits until the page has subscribed to it first (a real event sent before
 * the page listens is simply lost, so tests must not race hydration).
 */
export async function emitShellEvent(page: Page, name: string, payload?: unknown) {
  await page.waitForFunction(
    (eventName) =>
      (window as unknown as { __desktopStub?: Stub }).__desktopStub?.listenerCount(eventName) ?? 0,
    name,
  );
  await page.evaluate(
    ({ eventName, value }) =>
      (window as unknown as { __desktopStub: Stub }).__desktopStub.emitEvent(eventName, value),
    { eventName: name, value: payload },
  );
}

/** Changes what `update_check` answers from now on. */
export function setStubUpdate(page: Page, update: Partial<StubUpdateCheck>) {
  return page.evaluate((value) => {
    Object.assign((window as unknown as { __desktopStub: Stub }).__desktopStub.update, value);
  }, update);
}
