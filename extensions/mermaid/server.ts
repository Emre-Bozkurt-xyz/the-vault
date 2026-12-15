import "server-only";

import { defineServer } from "@/lib/extension-api/server";

import { describeParseError, mermaidParseError } from "./check";
import manifest from "./manifest";

export default defineServer(manifest, {
  // An agent can't see its diagram, so it hears here when the diagram won't draw.
  checkFence: async ({ source }) => {
    const error = await mermaidParseError(source);
    return error ? describeParseError(error) : null;
  },
});
