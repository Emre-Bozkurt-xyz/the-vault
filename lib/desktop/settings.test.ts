import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: { payload: unknown }) => void;

const FULL = {
  closeToTray: true,
  launchAtLogin: false,
  captureShortcut: "Ctrl+Alt+Space",
  captureShortcutError: null,
};

function stubShell(initial: unknown) {
  const handlers = new Map<string, Handler>();
  const unlisten = vi.fn();
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    if (command === "settings_get") return initial;
    if (command === "settings_set") {
      return { ...(initial as object), ...(args?.patch as object) };
    }
    return undefined;
  });
  const listen = vi.fn(async (name: string, handler: Handler) => {
    handlers.set(name, handler);
    return unlisten;
  });
  vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
  vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen } } });
  return { invoke, unlisten, emit: (payload: unknown) => handlers.get("settings-changed")?.({ payload }) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function load() {
  vi.resetModules();
  return import("@/lib/desktop/settings");
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("accelerator recording", () => {
  const key = (init: Partial<Parameters<Awaited<ReturnType<typeof load>>["acceleratorFromKeyEvent"]>[0]>) => ({
    key: "",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...init,
  });

  it("joins modifiers in a fixed order and upper-cases letters", async () => {
    const { acceleratorFromKeyEvent: a } = await load();
    expect(a(key({ key: "k", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+K");
    expect(a(key({ key: "K", shiftKey: true, altKey: true, ctrlKey: true, metaKey: true }))).toBe(
      "Ctrl+Alt+Shift+Super+K",
    );
  });

  it("names Space, Enter, Tab, arrows and function keys", async () => {
    const { acceleratorFromKeyEvent: a } = await load();
    expect(a(key({ key: " ", ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+Space");
    expect(a(key({ key: "Enter", ctrlKey: true }))).toBe("Ctrl+Enter");
    expect(a(key({ key: "Tab", altKey: true }))).toBe("Alt+Tab");
    expect(a(key({ key: "ArrowUp", ctrlKey: true }))).toBe("Ctrl+Up");
    expect(a(key({ key: "F12", ctrlKey: true }))).toBe("Ctrl+F12");
    expect(a(key({ key: "F24", shiftKey: true }))).toBe("Shift+F24");
  });

  it("prefers the physical key so Shift+1 stays a digit", async () => {
    const { acceleratorFromKeyEvent: a } = await load();
    expect(a(key({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+1");
    expect(a(key({ key: "Dead", code: "KeyQ", ctrlKey: true }))).toBe("Ctrl+Q");
  });

  it("rejects modifier-only, modifier-less and unsupported keys", async () => {
    const { acceleratorFromKeyEvent: a } = await load();
    expect(a(key({ key: "Control", ctrlKey: true }))).toBeNull();
    expect(a(key({ key: "Shift", shiftKey: true, altKey: true }))).toBeNull();
    expect(a(key({ key: "k" }))).toBeNull();
    expect(a(key({ key: "F5" }))).toBeNull();
    expect(a(key({ key: "Escape", ctrlKey: true }))).toBeNull();
    expect(a(key({ key: ",", ctrlKey: true }))).toBeNull();
    expect(a(key({ key: "F25", ctrlKey: true }))).toBeNull();
  });

  it("splits an accelerator into key caps", async () => {
    const { acceleratorParts } = await load();
    expect(acceleratorParts("Ctrl+Alt+Space")).toEqual(["Ctrl", "Alt", "Space"]);
  });
});

describe("settings commands", () => {
  it("sends the patch and resolves the normalized result", async () => {
    const shell = stubShell(FULL);
    const s = await load();
    const next = await s.saveDesktopSettings({ launchAtLogin: true });
    expect(shell.invoke).toHaveBeenCalledWith("settings_set", { patch: { launchAtLogin: true } });
    expect(next).toEqual({ ...FULL, launchAtLogin: true });
  });

  it("turns the hotkey off with a null shortcut", async () => {
    const shell = stubShell(FULL);
    const s = await load();
    const next = await s.saveDesktopSettings({ captureShortcut: null });
    expect(shell.invoke).toHaveBeenCalledWith("settings_set", { patch: { captureShortcut: null } });
    expect(next?.captureShortcut).toBeNull();
  });

  it("resolves null outside the shell", async () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    vi.stubGlobal("window", {});
    const s = await load();
    expect(await s.fetchDesktopSettings()).toBeNull();
    expect(await s.saveDesktopSettings({ closeToTray: false })).toBeNull();
  });

  it("fills missing fields with safe defaults", async () => {
    const s = await load();
    expect(s.normalizeDesktopSettings({ closeToTray: true })).toEqual({
      closeToTray: true,
      launchAtLogin: false,
      captureShortcut: null,
      captureShortcutError: null,
    });
    expect(s.normalizeDesktopSettings(undefined)).toBeNull();
  });
});

describe("settings store", () => {
  it("is loading on the server and before the first reply", async () => {
    stubShell(FULL);
    const s = await load();
    expect(s.getServerDesktopSettingsState()).toEqual({ status: "loading" });
    expect(s.getDesktopSettingsState()).toEqual({ status: "loading" });
  });

  it("loads once, follows settings-changed, and forgets on the last unsubscribe", async () => {
    const shell = stubShell(FULL);
    const s = await load();
    const listener = vi.fn();
    const off = s.subscribeDesktopSettings(listener);
    const off2 = s.subscribeDesktopSettings(() => {});
    await flush();
    expect(shell.invoke.mock.calls.filter(([c]) => c === "settings_get")).toHaveLength(1);
    expect(s.getDesktopSettingsState()).toEqual({ status: "ready", settings: FULL });

    shell.emit({ ...FULL, launchAtLogin: true });
    expect(s.getDesktopSettingsState()).toEqual({
      status: "ready",
      settings: { ...FULL, launchAtLogin: true },
    });

    off();
    expect(shell.unlisten).not.toHaveBeenCalled();
    off2();
    await flush();
    expect(shell.unlisten).toHaveBeenCalledTimes(1);
    expect(s.getDesktopSettingsState()).toEqual({ status: "loading" });
  });

  it("publishes the result of a save", async () => {
    stubShell(FULL);
    const s = await load();
    s.subscribeDesktopSettings(() => {});
    await flush();
    await s.saveDesktopSettings({ closeToTray: false });
    const state = s.getDesktopSettingsState();
    expect(state.status === "ready" && state.settings.closeToTray).toBe(false);
  });

  it("is unavailable when the shell does not answer settings_get", async () => {
    stubShell(undefined);
    const s = await load();
    s.subscribeDesktopSettings(() => {});
    await flush();
    expect(s.getDesktopSettingsState()).toEqual({ status: "unavailable" });
  });
});
