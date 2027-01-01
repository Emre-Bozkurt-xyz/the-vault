import "server-only";

import { and, asc, eq, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { assetFolderJoinLinks, assetFolderPermissions, assetFolders, users } from "@/db/schema";
import type { SharedFolderRole } from "@/lib/asset-folders";
import { decodeJoinToken, encodeJoinToken, shareTokenSecret } from "@/lib/share-token";
import { getFolderAccess } from "@/server/asset-folder-access";
import { publishAssetsChanged } from "@/server/asset-live";
import { AssetError } from "@/server/assets";
import { isUserBanActive } from "@/server/authz";

/**
 * Sharing a media folder with people (docs/39_SHARED_MEDIA_FOLDERS_PLAN.md):
 * the owner's list of members and the folder's join link. Only the owner
 * manages either; a member can only leave. What a role allows is
 * `server/asset-folder-access.ts`.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const MAX_MEMBERS = 200;

function notFound() {
  return new AssetError("Folder not found.", 404, "FOLDER_NOT_FOUND");
}

async function requireOwnedFolder(userId: string, folderId: string) {
  const access = await getFolderAccess(userId, folderId);
  // A member gets the same answer as a stranger: who else is in is the owner's.
  if (access?.role !== "owner") throw notFound();
}

const displayName = sql<string>`coalesce(${users.name}, ${users.username}, 'A Vault user')`;

export function joinLinkPath(linkId: string) {
  return `/join/${encodeJoinToken(linkId, shareTokenSecret())}`;
}

/** What the Share dialog shows its owner. */
export async function getFolderSharing(userId: string, folderId: string) {
  await requireOwnedFolder(userId, folderId);
  const [members, [link]] = await Promise.all([
    db
      .select({
        userId: users.id,
        name: displayName,
        username: users.username,
        image: users.image,
        role: assetFolderPermissions.role,
      })
      .from(assetFolderPermissions)
      .innerJoin(users, eq(users.id, assetFolderPermissions.userId))
      .where(eq(assetFolderPermissions.folderId, folderId))
      .orderBy(asc(assetFolderPermissions.createdAt)),
    db.select().from(assetFolderJoinLinks).where(eq(assetFolderJoinLinks.folderId, folderId)).limit(1),
  ]);
  return { members, joinLink: link ? { path: joinLinkPath(link.id), role: link.role } : null };
}

export type FolderSharing = Awaited<ReturnType<typeof getFolderSharing>>;

/** Gives one person a role, by id or exact username/email; sharing again changes the role. */
export async function shareFolderWith(input: {
  userId: string;
  folderId: string;
  target: { userId: string } | { query: string };
  role: SharedFolderRole;
}) {
  await requireOwnedFolder(input.userId, input.folderId);

  const byName = "query" in input.target ? input.target.query.trim().toLowerCase() : null;
  const [person] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      "userId" in input.target
        ? eq(users.id, input.target.userId)
        : or(eq(users.email, byName!), eq(users.username, byName!.replace(/^@/, ""))),
    )
    .limit(1);
  if (!person) throw new AssetError("No Vault user with that name or email.", 404, "USER_NOT_FOUND");
  if (person.id === input.userId) {
    throw new AssetError("This folder is already yours.", 400, "ALREADY_OWNER");
  }

  await requireRoomForMember(db, input.folderId, person.id);
  await db
    .insert(assetFolderPermissions)
    .values({ folderId: input.folderId, userId: person.id, role: input.role })
    .onConflictDoUpdate({
      target: [assetFolderPermissions.folderId, assetFolderPermissions.userId],
      set: { role: input.role, updatedAt: sql`now()` },
    });
  await publishAssetsChanged({ ownerIds: [input.userId], ids: [input.folderId] });
}

async function requireRoomForMember(reader: Tx | typeof db, folderId: string, userId: string) {
  const [row] = await reader
    .select({
      total: sql<number>`count(*)::int`,
      already: sql<boolean>`coalesce(bool_or(${assetFolderPermissions.userId} = ${userId}), false)`,
    })
    .from(assetFolderPermissions)
    .where(eq(assetFolderPermissions.folderId, folderId));
  if (row && !row.already && row.total >= MAX_MEMBERS) {
    throw new AssetError(`A folder can be shared with up to ${MAX_MEMBERS} people.`, 400, "TOO_MANY_MEMBERS");
  }
}

/**
 * The owner removes someone, or a member leaves. Removing someone also
 * replaces the join link, or they could open it and walk back in.
 */
export async function removeFolderMember(input: { userId: string; folderId: string; memberId: string }) {
  const access = await getFolderAccess(input.userId, input.folderId);
  const leaving = input.memberId === input.userId;
  if (!access || (!leaving && access.role !== "owner")) throw notFound();

  const removed = await db.transaction(async (tx) => {
    // The link first, as joining does, so the two can't deadlock.
    await tx
      .select({ id: assetFolderJoinLinks.id })
      .from(assetFolderJoinLinks)
      .where(eq(assetFolderJoinLinks.folderId, input.folderId))
      .for("update");
    const rows = await tx
      .delete(assetFolderPermissions)
      .where(
        and(
          eq(assetFolderPermissions.folderId, input.folderId),
          eq(assetFolderPermissions.userId, input.memberId),
        ),
      )
      .returning({ userId: assetFolderPermissions.userId });
    if (rows.length > 0 && !leaving) await replaceJoinLink(tx, input.folderId);
    return rows.length > 0;
  });
  if (!removed) {
    throw new AssetError(
      leaving ? "You have this folder through the one above it. Leave that one." : "They don't have access here.",
      404,
      "MEMBER_NOT_FOUND",
    );
  }

  // The row is gone, so the person is named rather than found.
  await publishAssetsChanged({ ownerIds: [access.ownerId, input.memberId], ids: [input.folderId] });
}

/** Same role, new URL; nothing if there is no link. */
async function replaceJoinLink(tx: Tx, folderId: string) {
  const [old] = await tx
    .delete(assetFolderJoinLinks)
    .where(eq(assetFolderJoinLinks.folderId, folderId))
    .returning({ role: assetFolderJoinLinks.role });
  if (old) await tx.insert(assetFolderJoinLinks).values({ folderId, role: old.role });
}

/** Turns the join link on, changes its role (same URL), makes a new one, or turns it off. */
export async function setJoinLink(input: {
  userId: string;
  folderId: string;
  change: { role: SharedFolderRole } | "replace" | "off";
}) {
  await requireOwnedFolder(input.userId, input.folderId);
  const { change, folderId } = input;
  if (change === "off") {
    await db.delete(assetFolderJoinLinks).where(eq(assetFolderJoinLinks.folderId, folderId));
  } else if (change === "replace") {
    await db.transaction((tx) => replaceJoinLink(tx, folderId));
  } else {
    await db
      .insert(assetFolderJoinLinks)
      .values({ folderId, role: change.role })
      .onConflictDoUpdate({ target: assetFolderJoinLinks.folderId, set: { role: change.role } });
  }
}

/** What a join token offers, or null: forged, replaced, folder binned, or owner banned. */
export async function resolveJoinToken(token: unknown) {
  const linkId = decodeJoinToken(token, shareTokenSecret());
  if (!linkId) return null;

  const [row] = await db
    .select({
      linkId: assetFolderJoinLinks.id,
      role: assetFolderJoinLinks.role,
      folderId: assetFolders.id,
      folderName: assetFolders.name,
      ownerId: assetFolders.ownerId,
      ownerName: displayName,
      bannedAt: users.bannedAt,
      bannedUntil: users.bannedUntil,
    })
    .from(assetFolderJoinLinks)
    .innerJoin(assetFolders, eq(assetFolders.id, assetFolderJoinLinks.folderId))
    .innerJoin(users, eq(users.id, assetFolders.ownerId))
    .where(and(eq(assetFolderJoinLinks.id, linkId), eq(assetFolders.status, "active")))
    .limit(1);
  if (!row || isUserBanActive(row)) return null;

  const { linkId: id, role, folderId, folderName, ownerId, ownerName } = row;
  return { linkId: id, role, folderId, folderName, ownerId, ownerName };
}

/**
 * Joins through a link: an ordinary permission row, so the owner sees and can
 * remove it. Never lowers a role the person already has. Returns the folder.
 */
export async function joinFolder(userId: string, token: unknown) {
  const offer = await resolveJoinToken(token);
  if (!offer) throw new AssetError("This invitation no longer works.", 404, "JOIN_LINK_NOT_FOUND");
  if (offer.ownerId === userId) return offer.folderId;

  await db.transaction(async (tx) => {
    // Hold the link: a removal replacing it at this moment must win.
    const [link] = await tx
      .select({ role: assetFolderJoinLinks.role })
      .from(assetFolderJoinLinks)
      .where(eq(assetFolderJoinLinks.id, offer.linkId))
      .for("update");
    if (!link) throw new AssetError("This invitation no longer works.", 404, "JOIN_LINK_NOT_FOUND");
    await requireRoomForMember(tx, offer.folderId, userId);
    await tx
      .insert(assetFolderPermissions)
      .values({ folderId: offer.folderId, userId, role: link.role })
      .onConflictDoUpdate({
        target: [assetFolderPermissions.folderId, assetFolderPermissions.userId],
        set: { role: link.role, updatedAt: sql`now()` },
        setWhere: sql`${assetFolderPermissions.role} = 'viewer'`,
      });
  });
  await publishAssetsChanged({ ownerIds: [offer.ownerId], ids: [offer.folderId] });
  return offer.folderId;
}
