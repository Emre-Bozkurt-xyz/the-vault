import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { users } from "@/db/schema";
import { createCollabToken } from "@/lib/collab-token";
import { isUserBanActive } from "@/server/authz";
import { getDocumentForUserWithOptionalShareLink } from "@/server/documents-data";

/**
 * A fresh collaboration room token for a user who can still edit the
 * document, or null. The editor asks for one whenever its token is near
 * expiry (tokens last four hours, and a tab left open past that could never
 * reconnect after a sleep or a network drop). Access is derived again here,
 * exactly as the document page derives it, so revoked access or a ban stops
 * the refresh too; the collab server re-checks on connect as well.
 */
export async function issueCollabToken(input: {
  userId: string;
  documentId: string;
  shareLinkId?: string | null;
}) {
  const [user] = await db
    .select({
      // The profile nickname is stored as `name`.
      name: users.name,
      email: users.email,
      image: users.image,
      bannedAt: users.bannedAt,
      bannedUntil: users.bannedUntil,
    })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!user || isUserBanActive({ bannedAt: user.bannedAt, bannedUntil: user.bannedUntil })) {
    return null;
  }

  const document = await getDocumentForUserWithOptionalShareLink(
    input.userId,
    input.documentId,
    input.shareLinkId ?? null,
  );

  if (!document?.access.canEdit) {
    return null;
  }

  return createCollabToken({
    documentId: document.id,
    userId: input.userId,
    role: document.access.role === "owner" ? "owner" : "editor",
    name: user.name ?? null,
    email: user.email ?? null,
    image: user.image ?? null,
    shareLinkId: input.shareLinkId ?? null,
  });
}
