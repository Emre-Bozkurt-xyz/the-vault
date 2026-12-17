import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerVaultDocumentTools } from "@/lib/mcp/document-tools";
import { registerVaultDocumentWriteTools } from "@/lib/mcp/document-write-tools";
import { registerVaultExtensionTools } from "@/lib/mcp/extension-tools";
import { registerVaultGuideTools } from "@/lib/mcp/guide-tools";
import { registerVaultSnippetTools } from "@/lib/mcp/snippet-tools";

/** Every tool the MCP server offers: the one list the route and the tests share. */
export function registerVaultTools(server: McpServer): void {
  registerVaultDocumentTools(server);
  registerVaultDocumentWriteTools(server);
  registerVaultExtensionTools(server);
  registerVaultSnippetTools(server);
  registerVaultGuideTools(server);
}
