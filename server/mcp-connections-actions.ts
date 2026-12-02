"use server";

import { z } from "zod";

import { requireActiveUser } from "@/server/authz";
import {
  listConnectedAppsForUser,
  revokeConnectedAppForUser,
  type ConnectedApp,
} from "@/server/mcp-connections";

/** Settings → Connected apps: the signed-in user's live grants, with usage. */
export async function listConnectedAppsAction(): Promise<ConnectedApp[]> {
  const user = await requireActiveUser();
  return listConnectedAppsForUser(user.id);
}

const clientIdSchema = z.string().min(1).max(200);

/** Revokes the signed-in user's grant to one app. Another user's grant is untouched. */
export async function revokeConnectedAppAction(
  clientId: string,
): Promise<{ ok: true; revoked: number } | { ok: false }> {
  const user = await requireActiveUser();
  const parsed = clientIdSchema.safeParse(clientId);

  if (!parsed.success) {
    return { ok: false };
  }

  const revoked = await revokeConnectedAppForUser(user.id, parsed.data);
  return { ok: true, revoked };
}
