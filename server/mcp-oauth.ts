import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { mcpClients } from "@/db/schema";
import type { AuthorizationParams } from "@/lib/mcp/authorize-request";
import {
  checkRedirectUri,
  describeRedirectTarget,
  displayClientName,
  type RedirectTarget,
} from "@/lib/mcp/oauth-clients";

export type AuthorizingClient = {
  id: string;
  /** Self-reported at registration; cleaned for display, never verified. */
  name: string | null;
  redirectTarget: RedirectTarget;
  registeredAt: Date;
};

/**
 * Looks up the client an authorization request names and checks its redirect
 * URI: registered for that client (exact match) and still safe to redirect to
 * (`checkRedirectUri`). Null means the request must end on an error page,
 * never a redirect. Used by both the consent page and its server action.
 */
export async function resolveAuthorizingClient(
  params: Pick<AuthorizationParams, "clientId" | "redirectUri">,
): Promise<AuthorizingClient | null> {
  const [client] = await db
    .select({
      id: mcpClients.id,
      clientName: mcpClients.clientName,
      redirectUris: mcpClients.redirectUris,
      createdAt: mcpClients.createdAt,
    })
    .from(mcpClients)
    .where(eq(mcpClients.id, params.clientId))
    .limit(1);

  if (!client || !client.redirectUris.includes(params.redirectUri)) {
    return null;
  }

  const checked = checkRedirectUri(params.redirectUri);

  if (!checked.ok) {
    return null;
  }

  return {
    id: client.id,
    name: displayClientName(client.clientName),
    redirectTarget: describeRedirectTarget(checked.url),
    registeredAt: client.createdAt,
  };
}
