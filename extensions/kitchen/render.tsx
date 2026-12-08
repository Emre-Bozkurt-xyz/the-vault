import { defineRender } from "@/lib/extension-api";

import manifest from "./manifest";

export default defineRender(manifest, {
  blocks: {
    // Components load lazily; never import one statically here.
    pantry: {
      form: "container",
      live: "widget",
      load: () => import("./PantryBlock"),
    },
    ingredients: {
      form: "container",
      live: "widget",
      load: () => import("./IngredientsBlock"),
    },
  },
});
