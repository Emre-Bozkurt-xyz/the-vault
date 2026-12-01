import { afterEach, describe, expect, it, vi } from "vitest";

import { desktopInvoke, desktopListen, getDesktopAppInfo } from "@/lib/desktop/bridge";

function stubShell(tauri?: unknown) {
  vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
  vi.stubGlobal("window", tauri === undefined ? {} : { __TAURI__: tauri });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("in a browser", () => {
  it("invoke resolves null and listen is a no-op", async () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    vi.stubGlobal("window", {
      __TAURI__: { core: { invoke: vi.fn() }, event: { listen: vi.fn() } },
    });
    expect(await desktopInvoke("app_info")).toBeNull();
    expect(await getDesktopAppInfo()).toBeNull();
    expect(() => desktopListen("x", () => {})()).not.toThrow();
  });
  it("works on the server", async () => {
    expect(await desktopInvoke("app_info")).toBeNull();
    expect(() => desktopListen("x", () => {})()).not.toThrow();
  });
});

describe("in the shell", () => {
  it("resolves null when window.__TAURI__ is missing", async () => {
    stubShell();
    expect(await desktopInvoke("app_info")).toBeNull();
  });

  it("returns the command result", async () => {
    const info = { version: "0.1.0", targetUrl: "https://vault.example", debug: false };
    const invoke = vi.fn().mockResolvedValue(info);
    stubShell({ core: { invoke }, event: { listen: vi.fn() } });
    expect(await getDesktopAppInfo()).toEqual(info);
    expect(invoke).toHaveBeenCalledWith("app_info", undefined);
    await desktopInvoke("other", { a: 1 });
    expect(invoke).toHaveBeenLastCalledWith("other", { a: 1 });
  });

  it("catches a rejected invoke and resolves null", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubShell({
      core: { invoke: vi.fn().mockRejectedValue(new Error("nope")) },
      event: { listen: vi.fn() },
    });
    expect(await desktopInvoke("app_info")).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("delivers event payloads", async () => {
    let emit: (e: { payload: unknown }) => void = () => {};
    const listen = vi.fn(async (_name: string, h: typeof emit) => {
      emit = h;
      return () => {};
    });
    stubShell({ core: { invoke: vi.fn() }, event: { listen } });
    const handler = vi.fn();
    desktopListen("ping", handler);
    await Promise.resolve();
    emit({ payload: 42 });
    expect(handler).toHaveBeenCalledWith(42);
  });

  it("unsubscribes after the listen promise resolved", async () => {
    const unlisten = vi.fn();
    stubShell({
      core: { invoke: vi.fn() },
      event: { listen: vi.fn().mockResolvedValue(unlisten) },
    });
    const off = desktopListen("ping", () => {});
    await Promise.resolve();
    await Promise.resolve();
    off();
    expect(unlisten).toHaveBeenCalledTimes(1);
    off();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes once the listen promise resolves if cancelled first", async () => {
    const unlisten = vi.fn();
    let resolve!: (fn: () => void) => void;
    stubShell({
      core: { invoke: vi.fn() },
      event: { listen: vi.fn(() => new Promise((r) => (resolve = r))) },
    });
    const off = desktopListen("ping", () => {});
    off();
    expect(unlisten).not.toHaveBeenCalled();
    resolve(unlisten);
    await Promise.resolve();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
