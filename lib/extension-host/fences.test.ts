import { describe, expect, it } from "vitest";

import type { ExtensionManifest } from "@/lib/extension-api";

import { buildFenceOwners, drawnFence } from "./fences";

const manifest = (id: string, fences: string[]) =>
  ({ id, name: id, version: 1, description: "", category: "editor", permissions: [], syntax: { fences } }) as ExtensionManifest;

describe("buildFenceOwners", () => {
  it("maps each claimed language to its extension", () => {
    expect([...buildFenceOwners([manifest("vault.a", ["Dot"]), manifest("vault.b", ["abc"])])]).toEqual([
      ["dot", "vault.a"],
      ["abc", "vault.b"],
    ]);
  });

  it("refuses a language claimed twice, or one that is code", () => {
    expect(() => buildFenceOwners([manifest("vault.a", ["dot"]), manifest("vault.b", ["DOT"])])).toThrow(/claimed by both/);
    expect(() => buildFenceOwners([manifest("vault.a", ["py"])])).toThrow(/code language/);
    expect(() => buildFenceOwners([manifest("vault.a", ["svg"])])).toThrow(/code language/);
  });
});

describe("drawnFence", () => {
  it("knows core's fences, the installed extensions' and plain code", () => {
    expect(drawnFence("html render")).toEqual({ owner: null, name: "html" });
    expect(drawnFence("Mermaid  title=x")).toEqual({ owner: "vault.mermaid", name: "mermaid" });
    expect(drawnFence("html")).toBeNull();
    expect(drawnFence("")).toBeNull();
  });
});
