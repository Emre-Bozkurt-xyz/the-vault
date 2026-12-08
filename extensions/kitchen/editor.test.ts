import { describe, expect, it } from "vitest";

import { runCommand } from "@/lib/extension-api/testing";

import editor, { NEW_PANTRY } from "./editor";

describe("vault.kitchen editor", () => {
  it("inserts an empty pantry on its own lines", async () => {
    const result = await runCommand(editor, "vault.kitchen.insertPantry", "Text|");
    expect(result.markdown).toBe(`Text\n\n${NEW_PANTRY}\n`);
  });
});
