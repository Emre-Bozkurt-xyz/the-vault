import type { McpCallKind, McpCallOutcome } from "@/lib/mcp/usage";

/**
 * Structured server log lines for MCP tool calls (docs/15 Phase 4). A line
 * carries the tool, the extension action id, the acting user and client ids,
 * the outcome and the duration. Never arguments, results, error messages (they
 * can quote document text) or tokens.
 */
export type McpLogEvent = {
  event: "tool_call";
  tool: string;
  action?: string;
  kind: McpCallKind;
  outcome: McpCallOutcome;
  userId: string | null;
  clientId: string | null;
  durationMs: number;
  limitScope?: "all" | "write" | "image";
  retryAfterMs?: number;
};

/** One JSON line on stdout; `docker logs vault | grep '"scope":"mcp"'` finds them. */
export function logMcpEvent(event: McpLogEvent): void {
  console.info(JSON.stringify({ scope: "mcp", ...event }));
}
