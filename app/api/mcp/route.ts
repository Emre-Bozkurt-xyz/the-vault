import { createMcpHandler, withMcpAuth } from "mcp-handler";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

import { vaultMcpInstructions } from "@/lib/mcp/instructions";
import { resolveAccessToken } from "@/lib/mcp/oauth";
import { instrumentMcpTools } from "@/lib/mcp/observability";
import { refuseOverBudgetToolCalls } from "@/lib/mcp/rate-limits";
import { registerVaultTools } from "@/lib/mcp/register";

// Streamable HTTP MCP endpoint at `/api/mcp`. `mcp-handler` appends `/mcp` to
// `basePath`, so `basePath: "/api"` matches this route. SSE is disabled
// (removed from the MCP spec as of 2025-03-26).
const baseHandler = createMcpHandler(
  (server) => {
    // Logs and records every tool call (lib/mcp/observability.ts).
    instrumentMcpTools(server);
    registerVaultTools(server);
  },
  {
    serverInfo: { name: "vault", version: "0.3.0" },
    instructions: vaultMcpInstructions,
  },
  {
    basePath: "/api",
    disableSse: true,
    verboseLogs: process.env.NODE_ENV !== "production",
  },
);

/**
 * Resolves the bearer to an acting user. In production this is an OAuth access
 * token issued by our authorization server. In local dev, when no token is
 * presented, `MCP_DEV_USER_ID` stands in so the Inspector works without OAuth.
 * The user id rides on `AuthInfo.extra.userId`, which tools read via
 * `resolveMcpUserId`.
 */
async function verifyToken(
  _request: Request,
  bearerToken?: string,
): Promise<AuthInfo | undefined> {
  if (bearerToken) {
    const resolved = await resolveAccessToken(bearerToken);

    if (!resolved) {
      return undefined;
    }

    return {
      token: bearerToken,
      clientId: resolved.clientId,
      scopes: resolved.scope ? [resolved.scope] : [],
      expiresAt: resolved.expiresAtSeconds,
      extra: { userId: resolved.userId },
    };
  }

  const devUserId = process.env.MCP_DEV_USER_ID?.trim();

  if (devUserId && process.env.NODE_ENV !== "production") {
    return {
      token: "dev",
      clientId: "dev",
      scopes: [],
      extra: { userId: devUserId },
    };
  }

  return undefined;
}

/**
 * Refuses a tool call over the grant's per-minute budget (lib/mcp/rate-limits.ts)
 * with a JSON-RPC error before the MCP server runs it. `withMcpAuth` has already
 * resolved the bearer and put it on `request.auth`.
 */
async function rateLimitedHandler(request: Request): Promise<Response> {
  const authInfo = (request as Request & { auth?: AuthInfo }).auth;
  const refusal = await refuseOverBudgetToolCalls(request, authInfo);
  return refusal ?? baseHandler(request);
}

const handler = withMcpAuth(rateLimitedHandler, verifyToken, {
  required: true,
  resourceMetadataPath: "/.well-known/oauth-protected-resource",
});

export { handler as GET, handler as POST };

export const runtime = "nodejs";
export const maxDuration = 60;
