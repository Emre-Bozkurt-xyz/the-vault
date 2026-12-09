import { describe, expect, it } from "vitest";

import { runCommand } from "@/lib/extension-api/testing";

import editor, { NEW_PANTRY } from "./editor";

describe("vault.kitchen editor", () => {
  it("inserts an empty pantry on its own lines", async () => {
    const result = await runCommand(editor, "vault.kitchen.insertPantry", "Text|");
    expect(result.markdown).toBe(`Text\n\n${NEW_PANTRY}\n`);
  });

  it("turns a selected kitchen list into a pantry", async () => {
    const result = await runCommand(
      editor,
      "vault.kitchen.insertPantry",
      "Intro\n\n|### Fridge\n- Eggs\n- Rice (almost out)|",
    );
    expect(result.markdown).toBe("Intro\n\n:::pantry\n### Fridge\n- Eggs\n- Rice :level[low]\n:::\n");
  });

  it("inserts an empty ingredient card with the cursor on its first line", async () => {
    const result = await runCommand(editor, "vault.kitchen.insertIngredients", "|");
    expect(result.markdown).toBe(":::ingredients\n- \n:::\n");
    expect(result.cursor).toBe(":::ingredients\n- ".length);
  });

  it("turns a selected list into an ingredient card", async () => {
    const result = await runCommand(
      editor,
      "vault.kitchen.insertIngredients",
      "# Mac\n\n|## Ingredients\n- 1 lb pasta\n- 2 cups cheese|\n\nSteps",
    );
    expect(result.markdown).toBe("# Mac\n\n:::ingredients\n- 1 lb pasta\n- 2 cups cheese\n:::\n\n\nSteps");
  });
});
