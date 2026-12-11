import { defineRender } from "@/lib/extension-api";

import manifest from "./manifest";

export default defineRender(manifest, {
  blocks: {
    // Components load lazily; never import one statically here.
    pantry: {
      form: "container",
      live: "widget",
      load: () => import("./pantry/PantryBlock"),
    },
    ingredients: {
      form: "container",
      live: "widget",
      load: () => import("./IngredientsBlock"),
    },
    // The dashboard blocks share one chunk and one data snapshot.
    kitchens: { form: "leaf", live: "widget", load: () => import("./FoodBlocks").then((m) => ({ default: m.KitchensBlock })) },
    "use-soon": { form: "leaf", live: "widget", load: () => import("./FoodBlocks").then((m) => ({ default: m.UseSoonBlock })) },
    shopping: { form: "leaf", live: "widget", load: () => import("./FoodBlocks").then((m) => ({ default: m.ShoppingBlock })) },
    cookable: { form: "leaf", live: "widget", load: () => import("./FoodBlocks").then((m) => ({ default: m.CookableBlock })) },
    recipes: { form: "leaf", live: "widget", load: () => import("./FoodBlocks").then((m) => ({ default: m.RecipesBlock })) },
  },
});
