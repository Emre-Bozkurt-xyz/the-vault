import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import { assetFolderPermissions, assetFolders, assets } from "@/db/schema";
import { sharedFolderRoles, type FolderNode, type SharedFolderRole } from "@/lib/asset-folders";

/**
 * What a user may do in a media folder (docs/39_SHARED_MEDIA_FOLDERS_PLAN.md):
 * the one place that answers it. A folder's owner can do everything; a person
 * it is shared with has a role on it and its live subtree. A file's answer is
 * its folder's.
 *
 * Every folder and file inside a shared folder belongs to that folder's owner
 * (contributed files too), so acting for a member means acting on the owner's
 * tree within these limits. Callers decide how to refuse; `null` means the
 * user must not learn that it exists.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Tx | typeof db;

export type MediaRole = "owner" | SharedFolderRole;
export type FolderAccess = { folderId: string; ownerId: string; role: MediaRole };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function canEditRole(role: MediaRole) {
  return role !== "viewer";
}

/** The user's role on a live folder, or null: missing, binned, or not shared with them. */
export async function getFolderAccess(
  userId: string,
  folderId: string,
  reader: Reader = db,
): Promise<FolderAccess | null> {
  if (!uuid.test(folderId)) return null;

  // Binning is eager, so a live folder's ancestors are live; checking anyway
  // keeps a broken row from granting anything.
  const [row] = await reader.execute<{ owner_id: string; rank: number }>(sql`
    with recursive up(id, parent_id, owner_id, depth) as (
      select id, parent_id, owner_id, 0 from asset_folders
      where id = ${folderId} and status = 'active'
      union all
      select f.id, f.parent_id, f.owner_id, up.depth + 1 from asset_folders f
      join up on f.id = up.parent_id
      where f.status = 'active' and f.owner_id = up.owner_id and up.depth < 64
    )
    select
      (select owner_id from up where depth = 0) as owner_id,
      coalesce(max(case p.role when 'editor' then 2 when 'viewer' then 1 else 0 end), 0)::int as rank
    from up
    left join asset_folder_permissions p on p.folder_id = up.id and p.user_id = ${userId}
  `);

  if (!row?.owner_id) return null;
  if (row.owner_id === userId) return { folderId, ownerId: userId, role: "owner" };
  if (row.rank === 0) return null;
  return { folderId, ownerId: row.owner_id, role: row.rank >= 2 ? "editor" : "viewer" };
}

/**
 * The user's role on a live (`ready`) asset: its owner's, or their role on the
 * folder it sits in. Null for anything else, binned files included.
 */
export async function getAssetAccess(userId: string, assetId: string) {
  if (!uuid.test(assetId)) return null;
  const [asset] = await db
    .select({ ownerId: assets.ownerId, folderId: assets.folderId })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.status, "ready"), sql`${assets.deletedAt} is null`))
    .limit(1);
  if (!asset) return null;
  if (asset.ownerId === userId) return { ...asset, role: "owner" as MediaRole };
  if (!asset.folderId) return null;

  const access = await getFolderAccess(userId, asset.folderId);
  return access && access.ownerId === asset.ownerId ? { ...asset, role: access.role } : null;
}

/** The user's role on each of `ownerId`'s live `folders` that is shared with them. */
export async function rolesInTree(
  userId: string,
  folders: readonly Pick<FolderNode, "id" | "parentId">[],
  reader: Reader = db,
) {
  if (folders.length === 0) return new Map<string, SharedFolderRole>();
  const grants = await reader
    .select({ folderId: assetFolderPermissions.folderId, role: assetFolderPermissions.role })
    .from(assetFolderPermissions)
    .where(
      and(
        eq(assetFolderPermissions.userId, userId),
        inArray(
          assetFolderPermissions.folderId,
          folders.map((folder) => folder.id),
        ),
      ),
    );
  return sharedFolderRoles(folders, grants);
}

/** Owners with a live folder shared directly with this user. */
export async function ownersSharingWith(userId: string) {
  const rows = await db
    .selectDistinct({ ownerId: assetFolders.ownerId })
    .from(assetFolderPermissions)
    .innerJoin(assetFolders, eq(assetFolders.id, assetFolderPermissions.folderId))
    .where(
      and(
        eq(assetFolderPermissions.userId, userId),
        eq(assetFolders.status, "active"),
        sql`${assetFolders.ownerId} <> ${userId}`,
      ),
    );
  return rows.map((row) => row.ownerId);
}

/** Everyone any of these owners' folders are shared with (live notices). */
export async function membersOfOwners(ownerIds: readonly string[]) {
  if (ownerIds.length === 0) return [];
  const rows = await db
    .selectDistinct({ userId: assetFolderPermissions.userId })
    .from(assetFolderPermissions)
    .innerJoin(assetFolders, eq(assetFolders.id, assetFolderPermissions.folderId))
    .where(inArray(assetFolders.ownerId, [...ownerIds]));
  return rows.map((row) => row.userId);
}
