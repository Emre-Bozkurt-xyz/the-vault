import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerVaultDocumentTools } from "@/lib/mcp/document-tools";
import { registerVaultDocumentWriteTools } from "@/lib/mcp/document-write-tools";
import { registerVaultExtensionTools } from "@/lib/mcp/extension-tools";
import { registerVaultGuideTools } from "@/lib/mcp/guide-tools";
import { registerVaultSnippetTools } from "@/lib/mcp/snippet-tools";

/**
 * The server, refusing arguments a tool does not have. They used to be dropped
 * in silence: an agent that passed `path` to create_document got an untitled
 * document in the root and was told all was well (seen 2026-12-17).
 */
function refusingUnknownArguments(server: McpServer): McpServer {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: { inputSchema?: z.ZodRawShape },
    callback: unknown,
  ) => unknown;

  return {
    registerTool: (name: string, config: { inputSchema?: z.ZodRawShape }, callback: unknown) =>
      register(
        name,
        { ...config, inputSchema: z.strictObject(config.inputSchema ?? {}) as unknown as z.ZodRawShape },
        callback,
      ),
  } as unknown as McpServer;
}

/** Every tool the MCP server offers: the one list the route and the tests share. */
export function registerVaultTools(server: McpServer): void {
  const strict = refusingUnknownArguments(server);
  registerVaultDocumentTools(strict);
  registerVaultDocumentWriteTools(strict);
  registerVaultExtensionTools(strict);
  registerVaultSnippetTools(strict);
  registerVaultGuideTools(strict);
}
