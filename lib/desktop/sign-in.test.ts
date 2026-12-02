import { afterEach, describe, expect, it, vi } from "vitest";

import { desktopSignInStart } from "@/lib/desktop/sign-in";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("desktopSignInStart", () => {
  it("is unavailable in a browser and invokes nothing", async () => {
    const invoke = vi.fn();
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen: vi.fn() } } });
    expect(await desktopSignInStart()).toBe("unavailable");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("invokes sign_in_start with no arguments in the shell", async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
    vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen: vi.fn() } } });
    expect(await desktopSignInStart()).toBe("started");
    expect(invoke).toHaveBeenCalledWith("sign_in_start", undefined);
  });
});
