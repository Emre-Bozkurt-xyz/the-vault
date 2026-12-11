import { describe, expect, it } from "vitest";

import type { ExtensionManifest } from "@/lib/extension-api";

import { getPaletteCommands, installedManifests } from "./manifests";

describe("getPaletteCommands", () => {
  const manifest = {
    id: "vault.example",
    commands: [
      { id: "vault.example.insert", label: "Insert example", inserts: true },
      { id: "vault.example.toggle", label: "Toggle example" },
      { id: "vault.example.reset", label: "Reset example", inserts: false },
    ],
  } as unknown as ExtensionManifest;

  it("leaves out the commands that insert", () => {
    expect(getPaletteCommands(manifest).map((command) => command.id)).toEqual([
      "vault.example.toggle",
      "vault.example.reset",
    ]);
  });

  it("is empty for an extension without commands", () => {
    expect(getPaletteCommands({ id: "vault.none" } as unknown as ExtensionManifest)).toEqual([]);
  });
});

describe("installed extensions", () => {
  it("mark every command a slash item runs as inserting", () => {
    for (const manifest of installedManifests) {
      const palette = getPaletteCommands(manifest).map((command) => command.id);
      for (const item of manifest.slashCommands ?? []) {
        if (item.run) expect(palette, item.id).not.toContain(item.run.command);
      }
    }
  });

  it("offer a slash item for each inserting command, so none is out of reach", () => {
    for (const manifest of installedManifests) {
      const inserting = (manifest.commands ?? []).filter((command) => command.inserts);
      expect((manifest.slashCommands ?? []).length, manifest.id).toBeGreaterThanOrEqual(inserting.length);
    }
  });
});
