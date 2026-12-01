import { afterEach, describe, expect, it, vi } from "vitest";

import {
  desktopVersion,
  isDesktop,
  isDesktopRequest,
  parseDesktopUserAgent,
} from "@/lib/desktop/detect";

const BASE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0";

describe("parseDesktopUserAgent", () => {
  it("reads the version when the token is last", () => {
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop/0.1.0`)).toEqual({ version: "0.1.0" });
  });
  it("tolerates the token not being last", () => {
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop/1.2.3-beta.1 Extra/9`)).toEqual({
      version: "1.2.3-beta.1",
    });
  });
  it("returns null without the token", () => {
    expect(parseDesktopUserAgent(BASE)).toBeNull();
  });
  it("rejects look-alike tokens", () => {
    expect(parseDesktopUserAgent("NotVaultDesktop/1.0")).toBeNull();
    expect(parseDesktopUserAgent(`${BASE} NotVaultDesktop/1.0`)).toBeNull();
    expect(parseDesktopUserAgent(`${BASE} VaultDesktopX/1.0`)).toBeNull();
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop/1.0/x`)).toBeNull();
  });
  it("rejects a missing version", () => {
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop`)).toBeNull();
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop/`)).toBeNull();
    expect(parseDesktopUserAgent(`${BASE} VaultDesktop/ Foo/1`)).toBeNull();
  });
  it("handles null, undefined and empty", () => {
    expect(parseDesktopUserAgent(null)).toBeNull();
    expect(parseDesktopUserAgent(undefined)).toBeNull();
    expect(parseDesktopUserAgent("")).toBeNull();
  });
});

describe("isDesktopRequest", () => {
  it("checks the user-agent header", () => {
    const yes = new Headers({ "user-agent": `${BASE} VaultDesktop/0.1.0` });
    expect(isDesktopRequest(yes)).toBe(true);
    expect(isDesktopRequest(new Headers({ "user-agent": BASE }))).toBe(false);
    expect(isDesktopRequest(new Headers())).toBe(false);
  });
});

describe("client detection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is false on the server (no document)", () => {
    expect(isDesktop()).toBe(false);
    expect(desktopVersion()).toBeNull();
  });
  it("is false in a browser without the attribute", () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } });
    expect(isDesktop()).toBe(false);
    expect(desktopVersion()).toBeNull();
  });
  it("reads data-desktop on <html>", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
    expect(isDesktop()).toBe(true);
    expect(desktopVersion()).toBe("0.1.0");
  });
});
