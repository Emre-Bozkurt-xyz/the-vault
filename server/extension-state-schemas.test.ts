import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  checkDeclaredState,
  checkInstalledExtensionState,
  findStateDeclaration,
} from "@/server/extension-state-schemas";

const fake = (state: { key?: string; version: number; schema: z.ZodType }[]) => ({
  manifest: { id: "vault.fake" } as never,
  server: { state } as never,
});

describe("findStateDeclaration", () => {
  const exact = { key: "layout", version: 1, schema: z.object({}) };
  const any = { version: 2, schema: z.object({}) };

  it("prefers the exact key, then the key-less declaration", () => {
    expect(findStateDeclaration([any, exact], "layout")).toBe(exact);
    expect(findStateDeclaration([any, exact], "calendar:abc")).toBe(any);
    expect(findStateDeclaration([exact], "other")).toBeNull();
    expect(findStateDeclaration([], "default")).toBeNull();
  });
});

describe("checkDeclaredState", () => {
  const schema = z.object({ count: z.number() });

  it("accepts state matching the declaration and reports its version", () => {
    expect(checkDeclaredState(fake([{ key: "k", version: 3, schema }]), { stateKey: "k", state: { count: 1 } })).toEqual({
      ok: true,
      version: 3,
    });
  });

  it("refuses unknown extensions, undeclared keys, other versions and bad shapes", () => {
    expect(checkDeclaredState(undefined, { stateKey: "k", state: {} })).toMatchObject({ ok: false });
    expect(checkDeclaredState(fake([{ key: "k", version: 1, schema }]), { stateKey: "x", state: { count: 1 } })).toEqual({
      ok: false,
      error: 'vault.fake does not declare a state named "x".',
    });
    expect(
      checkDeclaredState(fake([{ key: "k", version: 1, schema }]), { stateKey: "k", state: { count: 1 }, version: 2 }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("version 1, not 2") });
    const bad = checkDeclaredState(fake([{ key: "k", version: 1, schema }]), { stateKey: "k", state: { count: "1" } });
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining("at count") });
  });

  it("refuses all writes for an extension that declares no state", () => {
    expect(checkDeclaredState(fake([]), { stateKey: "default", state: {} })).toMatchObject({ ok: false });
  });
});

describe("the installed extensions", () => {
  it("calendar: any block's key, entries checked", () => {
    const state = { entries: { e1: { type: "event", day: "2026-12-02", text: "Meet" } }, expanded: false };
    const ok = checkInstalledExtensionState("vault.calendar", { stateKey: "calendar:abc", state, version: 1 });
    expect(ok).toEqual({ ok: true, version: 1 });
    expect(
      checkInstalledExtensionState("vault.calendar", { stateKey: "calendar:abc", state: { entries: { e1: { day: 5 } } } }),
    ).toMatchObject({ ok: false });
  });

  it("stickers: only the layout state, with real items", () => {
    const state = { items: { s1: { assetId: "a", left: 1, top: 2, width: 120, rotation: 0 } } };
    expect(checkInstalledExtensionState("vault.stickers", { stateKey: "layout", state })).toEqual({ ok: true, version: 1 });
    expect(checkInstalledExtensionState("vault.stickers", { stateKey: "other", state })).toMatchObject({ ok: false });
    expect(
      checkInstalledExtensionState("vault.stickers", { stateKey: "layout", state: { items: { s1: { left: 1 } } } }),
    ).toMatchObject({ ok: false });
  });

  it("an extension that is not installed", () => {
    expect(checkInstalledExtensionState("vault.nope", { stateKey: "default", state: {} })).toEqual({
      ok: false,
      error: "Unknown extension.",
    });
  });
});
