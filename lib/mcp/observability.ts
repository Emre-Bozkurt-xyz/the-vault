import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { logMcpEvent } from "@/lib/mcp/log";
import { classifyMcpToolCall, extensionActionIdOf } from "@/lib/mcp/rate-limits";
import { recordMcpCall, type McpCallOutcome } from "@/lib/mcp/usage";

/**
 * Observability for MCP tool calls (docs/15 Phase 4): one structured log line
 * per call (`lib/mcp/log.ts`) and an entry in the grant's in-process usage
 * record (`lib/mcp/usage.ts`).
 */

type ToolExtra = {
  authInfo?: { clientId?: string; extra?: Record<string, unknown> };
};

type AnyToolCallback = (...callArgs: unknown[]) => unknown;

function grantOf(extra: unknown): { clientId: string | null; userId: string | null } {
  const authInfo = (extra as ToolExtra | undefined)?.authInfo;
  const userId = authInfo?.extra?.userId;
  return {
    clientId: typeof authInfo?.clientId === "string" ? authInfo.clientId : null,
    userId: typeof userId === "string" ? userId : null,
  };
}

function isErrorResult(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { isError?: unknown }).isError === true
  );
}

/**
 * Wraps one tool callback so every call is timed, logged and recorded. The
 * result (or thrown error) passes through untouched.
 */
export function instrumentToolCallback(
  tool: string,
  callback: AnyToolCallback,
  now: () => number = Date.now,
): AnyToolCallback {
  return async (...callArgs: unknown[]) => {
    const extra = callArgs[callArgs.length - 1];
    const args = callArgs.length > 1 ? callArgs[0] : undefined;
    const kind = classifyMcpToolCall(tool, args);
    const action = extensionActionIdOf(tool, args);
    const { clientId, userId } = grantOf(extra);
    const startedAt = now();
    let outcome: McpCallOutcome = "error";

    try {
      const result = await callback(...callArgs);
      outcome = isErrorResult(result) ? "error" : "ok";
      return result;
    } finally {
      const finishedAt = now();
      const durationMs = Math.max(0, finishedAt - startedAt);

      if (clientId && userId) {
        recordMcpCall({
          clientId,
          userId,
          call: { tool, action, kind, outcome, at: finishedAt, durationMs },
        });
      }

      logMcpEvent({
        event: "tool_call",
        tool,
        action,
        kind,
        outcome,
        userId,
        clientId,
        durationMs,
      });
    }
  };
}

/**
 * Instruments every tool registered on `server` from here on. Call it before
 * the `registerVault*Tools` functions, so the tool modules stay unaware of it.
 */
export function instrumentMcpTools(server: McpServer): void {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    callback: AnyToolCallback,
  ) => ReturnType<McpServer["registerTool"]>;

  const instrumented = (name: string, config: unknown, callback: AnyToolCallback) =>
    register(name, config, instrumentToolCallback(name, callback));

  server.registerTool = instrumented as unknown as McpServer["registerTool"];
}
