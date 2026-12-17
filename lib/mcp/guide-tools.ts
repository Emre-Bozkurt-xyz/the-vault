import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { READS } from "@/lib/mcp/annotations";
import { guideList, guideResult } from "@/lib/mcp/guide";
import { guideSectionInput } from "@/lib/mcp/inputs";
import { runTool } from "@/lib/mcp/tool-result";

/**
 * The user guides for agents. Drawn fences (docs/36_RENDERED_VISUALS_PLAN.md)
 * keep a tool of their own, as snippets do: its description is what makes an
 * agent read the rules before drawing.
 */
export function registerVaultGuideTools(server: McpServer): void {
  server.registerTool(
    "read_guide",
    {
      title: "Read a user guide",
      description:
        "How Vault's features work and the exact syntax to write them: callouts, boards, links and embeds, templates, properties, tasks, calendars, calculations, kitchen and more. Without `guide`, lists them. A long guide opens with its sections to choose from.",
      annotations: READS,
      inputSchema: {
        guide: z.string().trim().min(1).max(200).optional().describe("A guide's name, e.g. 'callouts'."),
        section: guideSectionInput,
      },
    },
    async ({ guide, section }) =>
      runTool(() => (guide ? guideResult(guide, section) : guideList())),
  );

  server.registerTool(
    "get_visual_guide",
    {
      title: "Get the guide to drawings, charts and HTML",
      description:
        "Read before putting a chart, diagram or laid-out block in a document. A ```mermaid, ```svg or ```html render fence is drawn in place for every reader. Says which to use, the theme's colours, sizing for phones, how scripts run and what is left out.",
      annotations: READS,
      inputSchema: { section: guideSectionInput },
    },
    async ({ section }) => runTool(() => guideResult("visuals", section)),
  );
}
