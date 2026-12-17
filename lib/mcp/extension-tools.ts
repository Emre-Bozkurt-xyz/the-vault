import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { CHANGES, READS } from "@/lib/mcp/annotations";
import { actionOverview, extensionDetail } from "@/lib/mcp/extension-actions";
import { documentIdInput } from "@/lib/mcp/inputs";
import { failure, json, runTool, text, withoutNulls } from "@/lib/mcp/tool-result";
import { resolveMcpUserId } from "@/lib/mcp/user";
import { resolveDocumentId } from "@/lib/mcp/workspace-context";
import {
  listAgentActionsForUser,
  runAgentActionForUser,
} from "@/server/extensions";

/**
 * Registers the generic extension-action dispatcher tools. Rather than a tool per
 * extension, these two expose every enabled extension's declared agent actions:
 * `list_extension_actions` is discovery (an overview, then one extension's
 * actions with their inputs), and `run_extension_action` invokes one. This is
 * how variable, user-toggled, and future hub-sourced extensions become
 * agent-usable without bespoke MCP code per extension.
 */
export function registerVaultExtensionTools(server: McpServer): void {
  server.registerTool(
    "list_extension_actions",
    {
      title: "List extension actions",
      description:
        "What the user's extensions (tasks, calendars, kitchen, calculations, ...) let you do. Without `extension`, every action in a line each. With it, that extension's actions in full: how to combine them, and each one's id and input for run_extension_action.",
      annotations: READS,
      inputSchema: {
        extension: z.string().trim().min(1).max(100).optional().describe("E.g. 'tasks'."),
        documentId: documentIdInput
          .optional()
          .describe("With `extension`: also say what it has in this document (id or path)."),
      },
    },
    async ({ extension, documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const listing = await listAgentActionsForUser(
          userId,
          documentId ? await resolveDocumentId(userId, documentId) : undefined,
        );
        if (!extension) return text(actionOverview(listing));

        const detail = extensionDetail(listing, extension);
        return detail.ok ? text(detail.text) : failure(detail.error);
      }),
  );

  server.registerTool(
    "run_extension_action",
    {
      title: "Run an extension action",
      description:
        "Run one of the actions from list_extension_actions, which gives its id and input. Empty fields are left out of the result.",
      annotations: CHANGES,
      inputSchema: {
        actionId: z.string().describe("E.g. 'vault.tasks.listTasks'."),
        documentId: documentIdInput
          .optional()
          .describe("For actions that need one: document id or path."),
        input: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("The action's input."),
      },
    },
    async ({ actionId, documentId, input }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const result = await runAgentActionForUser({
          userId,
          actionId,
          documentId: documentId ? await resolveDocumentId(userId, documentId) : undefined,
          input: input ?? {},
        });
        return json(withoutNulls({ ok: true, ...result }));
      }),
  );
}
