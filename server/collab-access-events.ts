import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/db";

/**
 * Tells the collaboration server that edit access may have been removed, so
 * it re-checks the open sessions concerned right away and closes the ones that
 * lost access (docs/28_COLLAB_HARDENING_PLAN.md §2.1; the listener is in
 * `scripts/collab-server.mjs`, the rule in `scripts/collab-access.mjs`).
 *
 * Call it after any change that can take edit access away: a member removed or
 * downgraded, a share link disabled or changed, a document deleted or moved, a
 * folder permission removed, a folder moved or deleted, a group membership
 * removed, a user banned. Never fails the caller: a lost notice is caught by
 * the collab server's periodic re-check within minutes.
 */
export const COLLAB_ACCESS_CHANNEL = "vault_collab_access";

export type CollabAccessTarget = { documentIds: readonly string[] } | { userId: string };

export function collabAccessPayloads(target: CollabAccessTarget): string[] {
  if ("userId" in target) return [JSON.stringify({ u: target.userId })];
  return [...new Set(target.documentIds)].map((documentId) => JSON.stringify({ d: documentId }));
}

export async function notifyCollabAccessChanged(target: CollabAccessTarget): Promise<void> {
  for (const payload of collabAccessPayloads(target)) {
    try {
      await db.execute(sql`select pg_notify(${COLLAB_ACCESS_CHANNEL}, ${payload})`);
    } catch (error) {
      console.error("[collab-access] could not notify the collaboration server", error);
    }
  }
}
