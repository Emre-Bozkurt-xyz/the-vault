import { z } from "zod";

import { defineManifest } from "@/lib/extension-api";

export const kitchenSettingsSchema = z.object({
  /** Where kitchens and recipes live; null means everywhere the user can open. */
  folderId: z.string().uuid().nullable().default(null),
  /**
   * The kitchen the user is cooking in now (a kitchen id: its document id, or
   * `documentId#n` for a later block), set from the UI or by an agent.
   */
  currentKitchen: z.string().max(200).nullable().default(null),
  /** Use-by days of things in stock on the Tasks agenda. */
  agendaExpiries: z.boolean().default(true),
  /**
   * Per kitchen id, the undated things the user said "not sure" about in date
   * triage: the pantry's "N things in the fridge have no date" link stays
   * away until something new arrives undated (docs/33_KITCHEN_POLISH_PLAN.md §4.3).
   */
  undatedSeen: z.record(z.string().max(200), z.array(z.string().max(200)).max(300)).default({}),
});

export type KitchenSettings = z.infer<typeof kitchenSettingsSchema>;

export default defineManifest({
  id: "vault.kitchen",
  name: "Kitchen",
  version: 1,
  category: "editor",
  description:
    "Pantries that track what you have and what to use soon, ingredient cards that check a recipe against your kitchen, shopping lists, and agent actions for meal ideas.",
  defaultEnabled: false,
  permissions: ["document:read", "document:write"],
  // Rendering follows content: every reader sees a pantry as an inventory,
  // enabled or not. Editing it needs edit access to the document.
  syntax: {
    containers: ["pantry", "ingredients"],
    widgetContainers: ["pantry", "ingredients"],
    // The Food dashboard (plan §5.7): each reads the viewer's own kitchens.
    blocks: ["kitchens", "use-soon", "shopping", "cookable", "recipes"],
  },
  settings: {
    schema: kitchenSettingsSchema,
    defaults: { folderId: null, currentKitchen: null, agendaExpiries: true, undatedSeen: {} },
    sections: [
      {
        id: "kitchens",
        label: "Kitchens",
        fields: [
          {
            type: "folder",
            key: "folderId",
            label: "Food folder",
            description:
              "Where your kitchens and recipes live. Agents and the switchers look only here. With a folder chosen, an empty kitchen offers \"Set up the Food page\": the dashboard, added to the document in this folder titled like it (created when there is none, never over what is written).",
            emptyLabel: "Everywhere I can open",
          },
          {
            type: "toggle",
            key: "agendaExpiries",
            label: "Expiries on the agenda",
            description: "Show when things in your kitchens need using in the Tasks agenda.",
          },
        ],
      },
    ],
  },
  commands: [
    { id: "vault.kitchen.insertPantry", label: "Insert pantry", inserts: true },
    { id: "vault.kitchen.insertIngredients", label: "Make an ingredient card", inserts: true },
    { id: "vault.kitchen.insertDashboard", label: "Insert a Food dashboard", inserts: true },
  ],
  slashCommands: [
    {
      id: "vault.kitchen.slash-pantry",
      label: "pantry",
      title: "Pantry",
      keywords: "kitchen stock inventory fridge freezer groceries food",
      directive: "pantry",
      run: { command: "vault.kitchen.insertPantry" },
    },
    {
      id: "vault.kitchen.slash-ingredients",
      label: "ingredients",
      title: "Ingredient card",
      keywords: "recipe ingredients card kitchen cook servings scale",
      directive: "ingredients",
      run: { command: "vault.kitchen.insertIngredients" },
    },
    {
      id: "vault.kitchen.slash-dashboard",
      label: "food dashboard",
      title: "Food dashboard",
      keywords: "kitchen kitchens use soon cook tonight recipes gallery shopping dashboard",
      directive: "kitchens",
      run: { command: "vault.kitchen.insertDashboard" },
    },
  ],
});
