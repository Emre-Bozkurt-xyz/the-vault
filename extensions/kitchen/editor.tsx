import { Refrigerator } from "lucide-react";

import { defineEditor } from "@/lib/extension-api";

import manifest from "./manifest";

/** A new pantry starts with the three places most kitchens have. */
export const NEW_PANTRY = [":::pantry", "### Fridge", "", "### Freezer", "", "### Shelf", "", ":::"].join("\n");

export default defineEditor(manifest, {
  commands: {
    "vault.kitchen.insertPantry": (editor) => editor.insertBlock(NEW_PANTRY),
  },
  toolbar: [{ command: "vault.kitchen.insertPantry", label: "Insert pantry", icon: Refrigerator }],
});
