import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { mcpAuthCodes, mcpClients, mcpTokens } from "@/db/schema";
import {
  describeRedirectUri,
  displayClientName,
  type RedirectTarget,
} from "@/lib/mcp/oauth-clients";
import {
  forgetMcpGrantUsage,
  getMcpGrantUsage,
  type McpCallRecord,
} from "@/lib/mcp/usage";

/**
 * Apps a user has connected through Vault's OAuth authorization server (MCP
 * clients such as Claude, and integrations such as Den), for Settings →
 * Connected apps (docs/15 Phase 4).
 *
 * A connection is a grant: one client acting for one user. Its access tokens
 * rotate hourly (each refresh revokes the old row and inserts a new one), so a
 * grant is live while any of its rows is unrevoked and its refresh token
 * unexpired. Usage comes from the in-process record (`lib/mcp/usage.ts`),
 * which starts empty after a restart; the newest token's issue time is the
 * durable hint of recent activity, since clients refresh only while in use.
 */

export type ConnectedAppUsage = {
  trackedSince: number;
  lastUsedAt: number;
  calls: number;
  writes: number;
  errors: number;
  rateLimited: number;
  recent: McpCallRecord[];
};

export type ConnectedApp = {
  clientId: string;
  /** Self-reported at registration, cleaned for display; never verified. */
  name: string | null;
  redirectTarget: RedirectTarget | null;
  /** ISO time of the grant's first token. */
  firstConnectedAt: string;
  /** ISO time the newest live token was issued (authorization or refresh). */
  lastTokenIssuedAt: string | null;
  /** Null when this server process has seen no calls from the app. */
  usage: ConnectedAppUsage | null;
};

const liveToken = sql`(${mcpTokens.revokedAt} is null and coalesce(${mcpTokens.refreshExpiresAt}, ${mcpTokens.expiresAt}) > now())`;

export async function listConnectedAppsForUser(
  userId: string,
): Promise<ConnectedApp[]> {
  const rows = await db
    .select({
      clientId: mcpClients.id,
      clientName: mcpClients.clientName,
      redirectUris: mcpClients.redirectUris,
      firstConnectedAt: sql`min(${mcpTokens.createdAt})`.mapWith(mcpTokens.createdAt),
      lastTokenIssuedAt: sql`max(${mcpTokens.createdAt}) filter (where ${liveToken})`.mapWith(
        mcpTokens.createdAt,
      ),
    })
    .from(mcpTokens)
    .innerJoin(mcpClients, eq(mcpClients.id, mcpTokens.clientId))
    .where(eq(mcpTokens.userId, userId))
    .groupBy(mcpClients.id)
    .having(sql`bool_or(${liveToken})`);

  return rows
    .map((row): ConnectedApp => {
      const usage = getMcpGrantUsage(row.clientId, userId);
      const firstUri = row.redirectUris[0];

      return {
        clientId: row.clientId,
        name: displayClientName(row.clientName),
        redirectTarget: firstUri ? describeRedirectUri(firstUri) : null,
        firstConnectedAt: toIso(row.firstConnectedAt) ?? new Date(0).toISOString(),
        lastTokenIssuedAt: toIso(row.lastTokenIssuedAt),
        usage: usage
          ? {
              trackedSince: usage.trackedSince,
              lastUsedAt: usage.lastUsedAt,
              calls: usage.calls,
              writes: usage.writes,
              errors: usage.errors,
              rateLimited: usage.rateLimited,
              recent: usage.recent,
            }
          : null,
      };
    })
    .sort((a, b) => lastActivity(b) - lastActivity(a));
}

function toIso(value: Date | null | undefined): string | null {
  return value instanceof Date && !Number.isNaN(value.getTime())
    ? value.toISOString()
    : null;
}

function lastActivity(app: ConnectedApp): number {
  return Math.max(
    app.usage?.lastUsedAt ?? 0,
    app.lastTokenIssuedAt ? Date.parse(app.lastTokenIssuedAt) : 0,
  );
}

/**
 * Revokes every live MCP token of one user, for every client, and deletes any
 * authorization code not yet exchanged. Called when an admin bans the user, so
 * connected apps lose access at once; after a ban ends the user connects them
 * again. Returns how many tokens were revoked.
 */
export async function revokeAllMcpAccessForUser(userId: string): Promise<number> {
  const revoked = await db
    .update(mcpTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
    .returning({ clientId: mcpTokens.clientId });

  await db.delete(mcpAuthCodes).where(eq(mcpAuthCodes.userId, userId));

  for (const clientId of new Set(revoked.map((row) => row.clientId))) {
    forgetMcpGrantUsage(clientId, userId);
  }

  return revoked.length;
}

/**
 * Revokes every live token of one user's grant to one client, and any
 * authorization code not yet exchanged, so the app loses access on its next
 * request. Scoped to `userId`: a client id belonging to another user's grant
 * revokes nothing. Returns how many tokens were revoked.
 */
export async function revokeConnectedAppForUser(
  userId: string,
  clientId: string,
): Promise<number> {
  const revoked = await db
    .update(mcpTokens)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(mcpTokens.userId, userId),
        eq(mcpTokens.clientId, clientId),
        isNull(mcpTokens.revokedAt),
      ),
    )
    .returning({ accessTokenHash: mcpTokens.accessTokenHash });

  await db
    .delete(mcpAuthCodes)
    .where(and(eq(mcpAuthCodes.userId, userId), eq(mcpAuthCodes.clientId, clientId)));

  forgetMcpGrantUsage(clientId, userId);

  return revoked.length;
}
