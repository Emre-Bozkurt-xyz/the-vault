import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: { payload: unknown }) => void;

function stubShell(initial: unknown) {
  const handlers = new Map<string, Handler>();
  const unlisten = vi.fn();
  const invoke = vi.fn(async (command: string) =>
    command === "window_state" ? initial : undefined,
  );
  const listen = vi.fn(async (name: string, handler: Handler) => {
    handlers.set(name, handler);
    return unlisten;
  });
  vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
  vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen } } });
  return {
    invoke,
    listen,
    unlisten,
    emit: (payload: unknown) => handlers.get("window-state")?.({ payload }),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function load() {
  vi.resetModules();
  return import("@/lib/desktop/window");
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("window commands", () => {
  it("invoke the fixed command names", async () => {
    const shell = stubShell(null);
    const w = await load();
    await w.minimizeWindow();
    await w.toggleMaximizeWindow();
    await w.closeWindow();
    await w.showSnapLayouts();
    expect(shell.invoke.mock.calls.map((c) => c[0])).toEqual([
      "window_minimize",
      "window_toggle_maximize",
      "window_close",
      "window_snap_layouts",
    ]);
  });

  it("are no-ops outside the shell", async () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    vi.stubGlobal("window", {});
    const w = await load();
    expect(await w.closeWindow()).toBeNull();
    const off = w.subscribeWindowState(() => {});
    expect(w.getWindowState()).toEqual(w.DEFAULT_WINDOW_STATE);
    off();
  });
});

describe("window state store", () => {
  it("serves the default on the server", async () => {
    const w = await load();
    expect(w.getServerWindowState()).toEqual({ maximized: false, focused: true, fullscreen: false });
  });

  it("loads the initial state and notifies once", async () => {
    stubShell({ maximized: true, focused: false, fullscreen: false });
    const w = await load();
    const listener = vi.fn();
    const off = w.subscribeWindowState(listener);
    expect(w.getWindowState().maximized).toBe(false);
    await flush();
    expect(w.getWindowState()).toEqual({ maximized: true, focused: false, fullscreen: false });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("follows window-state events and ignores no-op repeats", async () => {
    const shell = stubShell({ maximized: false, focused: true, fullscreen: false });
    const w = await load();
    const listener = vi.fn();
    const off = w.subscribeWindowState(listener);
    await flush();
    shell.emit({ maximized: true, focused: true, fullscreen: false });
    shell.emit({ maximized: true, focused: true, fullscreen: false });
    expect(w.getWindowState().maximized).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("does not let a late initial reply overwrite a newer event", async () => {
    const shell = stubShell({ maximized: false, focused: true, fullscreen: false });
    const w = await load();
    const off = w.subscribeWindowState(() => {});
    shell.emit({ maximized: true, focused: true, fullscreen: false });
    await flush();
    expect(w.getWindowState().maximized).toBe(true);
    off();
  });

  it("shares one subscription and unlistens with the last subscriber", async () => {
    const shell = stubShell(null);
    const w = await load();
    const a = w.subscribeWindowState(() => {});
    const b = w.subscribeWindowState(() => {});
    await flush();
    expect(shell.listen).toHaveBeenCalledTimes(1);
    a();
    expect(shell.unlisten).not.toHaveBeenCalled();
    b();
    expect(shell.unlisten).toHaveBeenCalledTimes(1);
  });

  it("fills missing fields from the defaults", async () => {
    const shell = stubShell(null);
    const w = await load();
    const off = w.subscribeWindowState(() => {});
    await flush();
    shell.emit({ maximized: true });
    expect(w.getWindowState()).toEqual({ maximized: true, focused: true, fullscreen: false });
    off();
  });
});

describe("snap layouts preference", () => {
  it("round-trips the localStorage flag and notifies subscribers", async () => {
    const store = new Map<string, string>();
    const listeners = new Set<() => void>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      dispatchEvent: () => {
        for (const l of [...listeners]) l();
        return true;
      },
    });
    const w = await load();
    expect(w.snapLayoutsOnHoverEnabled()).toBe(false);
    const changed = vi.fn();
    const off = w.subscribeSnapLayoutsOnHover(changed);
    w.setSnapLayoutsOnHover(true);
    expect(store.get(w.SNAP_ON_HOVER_STORAGE_KEY)).toBe("1");
    expect(w.snapLayoutsOnHoverEnabled()).toBe(true);
    w.setSnapLayoutsOnHover(false);
    expect(store.has(w.SNAP_ON_HOVER_STORAGE_KEY)).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    off();
    expect(w.getServerSnapLayoutsOnHover()).toBe(false);
  });
});

describe("cssColorToHex", () => {
  it("turns opaque computed colours into #rrggbb", async () => {
    const { cssColorToHex } = await import("./window");
    expect(cssColorToHex("rgb(13, 13, 13)")).toBe("#0d0d0d");
    expect(cssColorToHex("rgba(255, 255, 255, 1)")).toBe("#ffffff");
    expect(cssColorToHex("rgb(7 7 7)")).toBe("#070707");
  });

  it("rejects transparent and unreadable colours", async () => {
    const { cssColorToHex } = await import("./window");
    expect(cssColorToHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(cssColorToHex("rgb(1 2 3 / 50%)")).toBeNull();
    expect(cssColorToHex("oklch(0.2 0 0)")).toBeNull();
    expect(cssColorToHex("transparent")).toBeNull();
  });
});
