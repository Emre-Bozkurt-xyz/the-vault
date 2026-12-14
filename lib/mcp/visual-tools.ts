import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { guideResult } from "@/lib/mcp/guide";
import { runTool } from "@/lib/mcp/tool-result";

/**
 * Drawn fences for agents (docs/36_RENDERED_VISUALS_PLAN.md). They are written
 * with the ordinary document tools, whose results carry `visualWarnings`; the
 * only tool of their own is the guide, the same one people read.
 */
export function registerVaultVisualTools(server: McpServer): void {
  server.registerTool(
    "get_visual_guide",
    {
      title: "Get the guide to drawings, charts and HTML",
      description:
        "Read this before putting a chart, diagram or laid-out block in a document. A ```mermaid, ```svg or ```html render fence is drawn in place for everyone who reads the document. The guide says which to use, and has the theme variables and chart colours, sizing for phones, how scripts run, what is left out (anything loaded from elsewhere) and worked examples. Pass `section` (a heading, e.g. 'Colours and fonts', 'Size', 'What is left out') to read one part.",
      inputSchema: {
        section: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("Return only the section under this heading (text or slug)."),
      },
    },
    async ({ section }) => runTool(() => guideResult("visuals", "get_visual_guide", section)),
  );
}
