import { ListChecks, Refrigerator } from "lucide-react";

import { defineEditor } from "@/lib/extension-api";

import { NEW_INGREDIENTS, wrapAsIngredientCard } from "./lib/ingredients";
import { wrapAsPantry } from "./lib/paste";
import manifest from "./manifest";

/** A new pantry starts with the three places most kitchens have. */
export const NEW_PANTRY = [":::pantry", "### Fridge", "", "### Freezer", "", "### Shelf", "", ":::"].join("\n");

/** The whole `Food` page (plan §5.7); each block also stands alone. */
export const NEW_DASHBOARD = [
  ":::kitchens",
  "",
  "## Cook tonight",
  "",
  ":::cookable",
  "",
  "## Use soon",
  "",
  ":::use-soon",
  "",
  "## Shopping",
  "",
  ":::shopping",
  "",
  "## Recipes",
  "",
  ":::recipes",
].join("\n");

export default defineEditor(manifest, {
  commands: {
    // With a selection (a kitchen list written before Kitchen), that list
    // becomes the pantry, wording kept; without one, an empty pantry.
    "vault.kitchen.insertPantry": (editor) => {
      const { text } = editor.selection();
      editor.insertBlock(text.trim() ? wrapAsPantry(text) : NEW_PANTRY);
    },
    // With a selection, the selected list becomes the card; without one, an
    // empty card with the cursor on its first line.
    "vault.kitchen.insertIngredients": (editor) => {
      const { text } = editor.selection();
      if (text.trim()) editor.insertBlock(wrapAsIngredientCard(text));
      else editor.insertBlock(NEW_INGREDIENTS, { cursorOffset: NEW_INGREDIENTS.indexOf("- ") + 2 });
    },
    "vault.kitchen.insertDashboard": (editor) => editor.insertBlock(NEW_DASHBOARD),
  },
  toolbar: [
    { command: "vault.kitchen.insertPantry", label: "Insert pantry", icon: Refrigerator },
    { command: "vault.kitchen.insertIngredients", label: "Ingredient card", icon: ListChecks },
  ],
});
