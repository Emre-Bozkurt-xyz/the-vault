import { defineRender } from "@/lib/extension-api";

import manifest from "./manifest";

export default defineRender(manifest, {
  fences: {
    mermaid: { load: () => import("./MermaidFence") },
  },
});
