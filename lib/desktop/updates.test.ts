import { afterEach, describe, expect, it, vi } from "vitest";

import { checkForUpdate, installUpdate, onUpdateAvailable, onUpdateReady } from "@/lib/desktop/updates";
import { hideCapture, finishCapture, openMainFromCapture, onCaptureSaved, onCaptureShown } from "@/lib/desktop/capture";

afterEach(() => vi.unstubAllGlobals());

function stubShell(reply: unknown = undefined) {
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  const invoke = vi.fn(async () => reply);
  const listen = vi.fn(async (name: string, h: (event: { payload: unknown }) => void) => {
    handlers.set(name, h);
    return () => {};
  });
  vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
  vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen } } });
  return { invoke, emit: (name: string, payload?: unknown) => handlers.get(name)?.({ payload }) };
}

describe("updates", () => {
  it("normalizes the check result", async () => {
    stubShell({ available: true, version: "0.2.0", notes: "", error: null });
    expect(await checkForUpdate()).toEqual({ available: true, version: "0.2.0", notes: null, error: null });
  });

  it("is null outside the shell", async () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    vi.stubGlobal("window", {});
    expect(await checkForUpdate()).toBeNull();
  });

  it("installs through update_install", async () => {
    const shell = stubShell(null);
    await installUpdate();
    expect(shell.invoke).toHaveBeenCalledWith("update_install", undefined);
  });

  it("hears update-available with a version only", async () => {
    const shell = stubShell();
    const seen: string[] = [];
    onUpdateAvailable((v) => seen.push(v));
    await Promise.resolve();
    shell.emit("update-available", { version: "1.2.3" });
    shell.emit("update-available", {});
    expect(seen).toEqual(["1.2.3"]);
  });

  it("hears update-ready (downloaded in the background) separately", async () => {
    const shell = stubShell();
    const ready: string[] = [];
    const available: string[] = [];
    onUpdateReady((v) => ready.push(v));
    onUpdateAvailable((v) => available.push(v));
    await Promise.resolve();
    shell.emit("update-ready", { version: "0.1.3" });
    shell.emit("update-ready", { version: " " });
    expect(ready).toEqual(["0.1.3"]);
    expect(available).toEqual([]);
  });
});

describe("capture", () => {
  it("uses the fixed command and event names", async () => {
    const shell = stubShell();
    await hideCapture();
    await finishCapture();
    await openMainFromCapture();
    expect(shell.invoke.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      "capture_hide",
      "capture_done",
      "capture_open_main",
    ]);
    const shown = vi.fn();
    const saved = vi.fn();
    onCaptureShown(shown);
    onCaptureSaved(saved);
    await Promise.resolve();
    shell.emit("capture-shown");
    shell.emit("capture-saved");
    expect(shown).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledTimes(1);
  });
});
