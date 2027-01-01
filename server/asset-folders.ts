import "server-only";

import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { assetFolders, assets, users } from "@/db/schema";
import {
  MAX_FOLDER_DEPTH,
  checkFolderMove,
  folderDepth,
  folderNameKey,
  normalizeFolderName,
  uniqueFolderName,
  type FolderNode,
} from "@/lib/asset-folders";
import { binPurgeAt } from "@/lib/asset-lifecycle";
import {
  AssetError,
  deleteFolderBinAssetsForever,
  emptyAssetBinForUser,
  listAssetsInSharedFolders,
  type UploadDestination,
} from "@/server/assets";
import { canEditRole, getFolderAccess, ownersSharingWith, rolesInTree } from "@/server/asset-folder-access";
import { publishAssetsChanged } from "@/server/asset-live";

/**
 * The media library's folder tree (docs/26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md
 * §4.2, §6). Every structural change runs in a transaction holding a per-user
 * advisory lock and re-checks the move/name rules (`lib/asset-folders.ts`)
 * against the tree as it is inside that lock, so two concurrent requests —
 * in this process or another — can never build a cycle, exceed the depth
 * limit, or create sibling folders with the same name.
 *
 * `userId` is whoever is acting. In a folder shared with them (docs/39) they
 * act on its owner's tree, and `withTree` works out, inside the same lock,
 * what they may touch there. Restoring and deleting for good stay the owner's.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockTree(tx: Tx, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`asset_folders:${userId}`}, 0))`,
  );
}

async function loadLiveFolders(tx: Tx | typeof db, userId: string): Promise<FolderNode[]> {
  return tx
    .select({ id: assetFolders.id, parentId: assetFolders.parentId, name: assetFolders.name })
    .from(assetFolders)
    .where(and(eq(assetFolders.ownerId, userId), eq(assetFolders.status, "active")));
}

function notFound() {
  return new AssetError("Folder not found.", 404, "FOLDER_NOT_FOUND");
}

function nameTaken(name: string) {
  return new AssetError(`A folder named “${name}” already exists here.`, 409, "FOLDER_NAME_TAKEN");
}

function isUniqueViolation(error: unknown): boolean {
  const candidate = error as { code?: string; cause?: unknown } | null;
  return candidate?.code === "23505" || (candidate?.cause ? isUniqueViolation(candidate.cause) : false);
}

/** Runs a tree mutation; a unique-index hit that slipped past the checks is a 409. */
async function mutateTree<T>(userId: string, run: (tx: Tx) => Promise<T>) {
  try {
    return await db.transaction(async (tx) => {
      await lockTree(tx, userId);
      return run(tx);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AssetError("A folder with that name already exists here.", 409, "FOLDER_NAME_TAKEN");
    }
    throw error;
  }
}

type Tree = {
  ownerId: string;
  isOwner: boolean;
  /** The owner's live folders. A member may be able to see only some: never return it whole. */
  folders: FolderNode[];
  /** Folders a member may add to and take from; null = all (the owner). */
  editable: ReadonlySet<string> | null;
  /** 404 unless the actor can see the folder, 403 unless they may change what is in it. */
  requireContents: (folderId: string) => FolderNode;
  /** The same for the folder itself (rename, move, bin): that is editing its parent. */
  requireFolder: (folderId: string) => FolderNode;
};

/**
 * Runs a mutation of the tree `anchorId` is in (null = the actor's own root),
 * with the actor's rights read inside the owner's lock.
 */
async function withTree<T>(
  userId: string,
  anchorId: string | null,
  run: (tx: Tx, tree: Tree) => Promise<T>,
): Promise<T> {
  let ownerId = userId;
  if (anchorId !== null) {
    if (!isUuid(anchorId)) throw notFound();
    const access = await getFolderAccess(userId, anchorId);
    if (!access) throw notFound();
    ownerId = access.ownerId;
  }

  return mutateTree(ownerId, async (tx) => {
    const folders = await loadLiveFolders(tx, ownerId);
    const isOwner = ownerId === userId;
    const roles = isOwner ? null : await rolesInTree(userId, folders, tx);
    const editable = roles
      ? new Set([...roles].filter(([, role]) => canEditRole(role)).map(([id]) => id))
      : null;
    const find = (folderId: string) => {
      const folder = folders.find((candidate) => candidate.id === folderId);
      if (!folder || (roles && !roles.has(folderId))) throw notFound();
      return folder;
    };

    return run(tx, {
      ownerId,
      isOwner,
      folders,
      editable,
      requireContents: (folderId) => {
        const folder = find(folderId);
        if (editable && !editable.has(folderId)) throw viewOnly();
        return folder;
      },
      requireFolder: (folderId) => {
        const folder = find(folderId);
        if (!editable) return folder;
        if (!editable.has(folderId)) throw viewOnly();
        if (!folder.parentId || !editable.has(folder.parentId)) {
          throw new AssetError("Only the owner can change the shared folder itself.", 403, "FOLDER_OWNER_ONLY");
        }
        return folder;
      },
    });
  });
}

function viewOnly() {
  return new AssetError("You can view this folder, but not change it.", 403, "FOLDER_VIEW_ONLY");
}

function requireName(raw: unknown) {
  const result = normalizeFolderName(raw);
  if (!result.ok) throw new AssetError(result.error, 400, "INVALID_FOLDER_NAME");
  return result.name;
}

function siblingNames(folders: FolderNode[], parentId: string | null, exceptId?: string) {
  return folders
    .filter((folder) => folder.parentId === parentId && folder.id !== exceptId)
    .map((folder) => folder.name);
}

/** The user's live folders, flat (the client builds the tree). */
export async function listFoldersForUser(userId: string) {
  return db
    .select({
      id: assetFolders.id,
      parentId: assetFolders.parentId,
      name: assetFolders.name,
      createdAt: assetFolders.createdAt,
      updatedAt: assetFolders.updatedAt,
    })
    .from(assetFolders)
    .where(and(eq(assetFolders.ownerId, userId), eq(assetFolders.status, "active")))
    .orderBy(asc(assetFolders.name));
}

/**
 * Folders other people shared with this user, flat, with their role in each. A
 * shared folder's own parent is not theirs to see, so it comes back as a root.
 */
export async function listFoldersSharedWithUser(userId: string) {
  const ownerIds = await ownersSharingWith(userId);
  const shared = await Promise.all(
    ownerIds.map(async (ownerId) => {
      const [folders, [owner]] = await Promise.all([
        listFoldersForUser(ownerId),
        db
          .select({ name: sql<string | null>`coalesce(${users.name}, ${users.username})` })
          .from(users)
          .where(eq(users.id, ownerId))
          .limit(1),
      ]);
      const roles = await rolesInTree(userId, folders);
      return folders.flatMap((folder) => {
        const role = roles.get(folder.id);
        if (!role) return [];
        const parentId = folder.parentId && roles.has(folder.parentId) ? folder.parentId : null;
        return [{ ...folder, parentId, role, ownerName: owner?.name ?? "A Vault user" }];
      });
    }),
  );
  return shared.flat();
}

/** Everything other people share with this user: the folders, and the live files in them. */
export async function listSharedLibrary(userId: string) {
  const folders = await listFoldersSharedWithUser(userId);
  const assets = await listAssetsInSharedFolders(userId, folders.map((folder) => folder.id));
  return { folders, assets };
}

/**
 * For upload routes: 404 unless the user can see the folder and it is live,
 * 403 unless they may add to it. Files put in someone else's folder belong to
 * that folder's owner (docs/39).
 */
export async function requireUploadDestination(
  userId: string,
  folderId: string | null,
): Promise<UploadDestination> {
  if (!folderId) return { folderId: null, ownerId: userId };
  const access = await getFolderAccess(userId, folderId);
  if (!access) throw notFound();
  if (!canEditRole(access.role)) throw viewOnly();
  return { folderId: access.folderId, ownerId: access.ownerId };
}

export async function createAssetFolder(input: {
  userId: string;
  name: unknown;
  parentId: string | null;
  /** `rename` picks "Name (2)" on a clash (folder drops); `error` answers 409. */
  onConflict?: "error" | "rename";
}) {
  const desired = requireName(input.name);

  const { ownerId, created } = await withTree(input.userId, input.parentId, async (tx, tree) => {
    const { folders, ownerId } = tree;
    if (input.parentId) tree.requireContents(input.parentId);
    if (folderDepth(folders, input.parentId) + 1 > MAX_FOLDER_DEPTH) {
      throw new AssetError("Folders can't be nested that deep.", 400, "FOLDER_TOO_DEEP");
    }

    const taken = siblingNames(folders, input.parentId);
    const clash = taken.some((name) => folderNameKey(name) === folderNameKey(desired));
    if (clash && input.onConflict !== "rename") throw nameTaken(desired);
    const name = clash ? uniqueFolderName(desired, taken) : desired;

    const [created] = await tx
      .insert(assetFolders)
      .values({ ownerId, parentId: input.parentId, name })
      .returning({
        id: assetFolders.id,
        parentId: assetFolders.parentId,
        name: assetFolders.name,
        createdAt: assetFolders.createdAt,
        updatedAt: assetFolders.updatedAt,
      });
    return { ownerId, created };
  });

  await publishAssetsChanged({ ownerIds: [ownerId], ids: [created.id] });
  return created;
}

export async function renameAssetFolder(input: { userId: string; folderId: string; name: unknown }) {
  const name = requireName(input.name);

  const { ownerId, renamed } = await withTree(input.userId, input.folderId, async (tx, tree) => {
    const { folders, ownerId } = tree;
    const folder = tree.requireFolder(input.folderId);

    const clash = siblingNames(folders, folder.parentId, folder.id).some(
      (sibling) => folderNameKey(sibling) === folderNameKey(name),
    );
    if (clash) throw nameTaken(name);

    const [renamed] = await tx
      .update(assetFolders)
      .set({ name, updatedAt: new Date() })
      .where(eq(assetFolders.id, folder.id))
      .returning({ id: assetFolders.id, parentId: assetFolders.parentId, name: assetFolders.name });
    return { ownerId, renamed };
  });

  await publishAssetsChanged({ ownerIds: [ownerId], ids: [renamed.id] });
  return renamed;
}

const moveRefusal: Record<string, string> = {
  "into-itself": "A folder can't be moved into itself.",
  "too-deep": "Folders can't be nested that deep.",
};

/**
 * Moves assets and folders into `targetFolderId` (null = library root), all or
 * nothing. Assets must be the user's live assets; folders the user's live
 * folders, each checked for cycles, depth and name clashes against the tree as
 * the earlier moves in the same request left it. Items already there are
 * skipped, not errors. A move stays inside one library, and a member's stays
 * inside what is shared with them.
 */
export async function moveAssetItems(input: {
  userId: string;
  assetIds: string[];
  folderIds: string[];
  targetFolderId: string | null;
}) {
  const { ownerId, moved } = await withTree(input.userId, input.targetFolderId, async (tx, tree) => {
    const { folders, ownerId } = tree;
    if (input.targetFolderId) tree.requireContents(input.targetFolderId);
    if (tree.editable) await requireMovableAssets(tx, tree, input.assetIds);

    const movedFolders: string[] = [];
    for (const folderId of input.folderIds) {
      const folder = tree.requireFolder(folderId);
      const check = checkFolderMove(folders, folderId, input.targetFolderId);
      if (!check.ok) {
        if (check.reason === "same-place") continue;
        if (check.reason === "name-taken") throw nameTaken(folder.name);
        throw new AssetError(moveRefusal[check.reason], 400, "FOLDER_MOVE_REFUSED");
      }

      folder.parentId = input.targetFolderId;
      movedFolders.push(folderId);
    }

    if (movedFolders.length > 0) {
      await tx
        .update(assetFolders)
        .set({ parentId: input.targetFolderId, updatedAt: new Date() })
        .where(inArray(assetFolders.id, movedFolders));
    }

    const movedAssets =
      input.assetIds.length === 0
        ? []
        : await tx
            .update(assets)
            .set({ folderId: input.targetFolderId, updatedAt: new Date() })
            .where(
              and(
                inArray(assets.id, input.assetIds),
                eq(assets.ownerId, ownerId),
                tree.editable ? inArray(assets.folderId, [...tree.editable]) : undefined,
                eq(assets.status, "ready"),
                isNull(assets.deletedAt),
                input.targetFolderId === null
                  ? sql`${assets.folderId} is not null`
                  : sql`${assets.folderId} is distinct from ${input.targetFolderId}`,
              ),
            )
            .returning({ id: assets.id });

    return { ownerId, moved: { folders: movedFolders, assets: movedAssets.map((row) => row.id) } };
  });

  if (moved.folders.length + moved.assets.length > 0) {
    await publishAssetsChanged({ ownerIds: [ownerId], ids: [...moved.folders, ...moved.assets] });
  }
  return moved;
}

/** A member may move only files already in folders they can edit; say so rather than skip the rest. */
async function requireMovableAssets(tx: Tx, tree: Tree, assetIds: string[]) {
  if (assetIds.length === 0) return;
  const movable = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(
      and(
        inArray(assets.id, assetIds),
        eq(assets.ownerId, tree.ownerId),
        inArray(assets.folderId, [...(tree.editable ?? [])]),
        eq(assets.status, "ready"),
      ),
    );
  if (movable.length !== new Set(assetIds).size) {
    throw new AssetError(
      "Files can only be moved around inside the shared folder. To add your own, upload them here.",
      400,
      "MOVE_ACROSS_LIBRARIES",
    );
  }
}

/**
 * Bins a folder with everything live inside it, in one step: each live
 * descendant folder and asset becomes `trashed` with this folder as its
 * marker. Things already binned on their own keep their own Bin entries.
 */
export async function trashAssetFolder(input: { userId: string; folderId: string }) {
  let publicIds: string[] = [];
  const { ownerId, trashed } = await withTree(input.userId, input.folderId, async (tx, tree) => {
    const { ownerId } = tree;
    tree.requireFolder(input.folderId);
    const subtree = await tx.execute<{ id: string }>(sql`
      with recursive tree(id) as (
        select ${assetFolders.id} from ${assetFolders}
        where ${assetFolders.id} = ${input.folderId}
          and ${assetFolders.ownerId} = ${ownerId}
          and ${assetFolders.status} = 'active'
        union all
        select child.id from asset_folders child
        join tree on child.parent_id = tree.id
        where child.status = 'active'
      )
      select id from tree
    `);
    const ids = [...subtree].map((row) => row.id);
    if (ids.length === 0) throw notFound();

    const now = new Date();
    await tx
      .update(assetFolders)
      .set({
        status: "trashed",
        trashedAt: now,
        trashedViaFolderId: sql`case when ${assetFolders.id} = ${input.folderId} then null else ${input.folderId}::uuid end`,
        updatedAt: now,
      })
      .where(inArray(assetFolders.id, ids));

    const binnedAssets = await tx
      .update(assets)
      .set({ status: "trashed", trashedAt: now, trashedViaFolderId: input.folderId, updatedAt: now })
      .where(
        and(
          inArray(assets.folderId, ids),
          eq(assets.ownerId, ownerId),
          eq(assets.status, "ready"),
          isNull(assets.deletedAt),
        ),
      )
      .returning({ id: assets.id, visibility: assets.visibility });
    publicIds = publicAssetIds(binnedAssets);

    return {
      ownerId,
      trashed: { id: input.folderId, folders: ids.length, assets: binnedAssets.length, trashedAt: now },
    };
  });

  await publishAssetsChanged({ ownerIds: [ownerId], ids: [trashed.id], publicIds });
  return trashed;
}

/**
 * Takes a folder out of the Bin with exactly what was binned along with it.
 * It goes back where it was if that folder is still live, otherwise to the
 * library root, and takes a "(2)" suffix if its name has been reused there.
 */
export async function restoreAssetFolder(input: { userId: string; folderId: string }) {
  if (!isUuid(input.folderId)) throw notFound();

  let publicIds: string[] = [];
  const restored = await mutateTree(input.userId, async (tx) => {
    const [folder] = await tx
      .select({ id: assetFolders.id, parentId: assetFolders.parentId, name: assetFolders.name })
      .from(assetFolders)
      .where(
        and(
          eq(assetFolders.id, input.folderId),
          eq(assetFolders.ownerId, input.userId),
          eq(assetFolders.status, "trashed"),
          isNull(assetFolders.trashedViaFolderId),
        ),
      )
      .limit(1);
    if (!folder) throw notFound();

    const live = await loadLiveFolders(tx, input.userId);
    const parentId =
      folder.parentId && live.some((candidate) => candidate.id === folder.parentId)
        ? folder.parentId
        : null;
    const name = uniqueFolderName(folder.name, siblingNames(live, parentId));
    const now = new Date();

    await tx
      .update(assetFolders)
      .set({ parentId, name, status: "active", trashedAt: null, trashedViaFolderId: null, updatedAt: now })
      .where(eq(assetFolders.id, folder.id));
    await tx
      .update(assetFolders)
      .set({ status: "active", trashedAt: null, trashedViaFolderId: null, updatedAt: now })
      .where(eq(assetFolders.trashedViaFolderId, folder.id));
    const restoredAssets = await tx
      .update(assets)
      .set({ status: "ready", trashedAt: null, trashedViaFolderId: null, updatedAt: now })
      .where(
        and(
          eq(assets.trashedViaFolderId, folder.id),
          eq(assets.ownerId, input.userId),
          eq(assets.status, "trashed"),
        ),
      )
      .returning({ id: assets.id, visibility: assets.visibility });
    publicIds = publicAssetIds(restoredAssets);

    return { id: folder.id, parentId, name, assets: restoredAssets.length };
  });

  await publishAssetsChanged({ ownerIds: [input.userId], ids: [restored.id], publicIds });
  return restored;
}

function publicAssetIds(rows: { id: string; visibility: "private" | "public" }[]) {
  return rows.filter((row) => row.visibility === "public").map((row) => row.id);
}

/**
 * Deletes a binned folder for good: the assets binned with it (bytes, quota,
 * renditions), then the folder rows. Things binned on their own inside it keep
 * their Bin entries and move to the root, so nothing disappears unannounced.
 */
export async function deleteAssetFolderForever(input: { userId: string; folderId: string }) {
  if (!isUuid(input.folderId)) throw notFound();

  const [folder] = await db
    .select({ id: assetFolders.id })
    .from(assetFolders)
    .where(
      and(
        eq(assetFolders.id, input.folderId),
        eq(assetFolders.ownerId, input.userId),
        eq(assetFolders.status, "trashed"),
        isNull(assetFolders.trashedViaFolderId),
      ),
    )
    .limit(1);
  if (!folder) throw notFound();

  const deleted = await deleteFolderBinAssetsForever(input.userId, [folder.id]);
  await removeFolderUnits(input.userId, [folder.id]);
  return { id: folder.id, deletedAssets: deleted.length };
}

/**
 * Deletes the rows of binned folder units (each Bin folder plus everything
 * carrying its marker), first moving anything else under them to the root.
 */
async function removeFolderUnits(userId: string, unitIds: string[]) {
  if (unitIds.length === 0) return 0;

  const removed = await mutateTree(userId, async (tx) => {
    const inUnit = or(
      inArray(assetFolders.id, unitIds),
      inArray(assetFolders.trashedViaFolderId, unitIds),
    );
    const members = await tx
      .select({ id: assetFolders.id })
      .from(assetFolders)
      .where(and(inUnit, eq(assetFolders.status, "trashed")));
    const memberIds = members.map((row) => row.id);
    if (memberIds.length === 0) return 0;

    // Folders binned on their own under a unit folder outlive it at the root.
    await tx
      .update(assetFolders)
      .set({ parentId: null })
      .where(
        and(
          inArray(assetFolders.parentId, memberIds),
          sql`${assetFolders.id} not in (${sql.join(memberIds.map((id) => sql`${id}::uuid`), sql`, `)})`,
        ),
      );
    await tx
      .update(assets)
      .set({ folderId: null })
      .where(inArray(assets.folderId, memberIds));

    const removed = await tx
      .delete(assetFolders)
      .where(inArray(assetFolders.id, memberIds))
      .returning({ id: assetFolders.id });
    return removed.length;
  });

  // The rows are gone, so the owner is named rather than resolved from ids.
  if (removed > 0) await publishAssetsChanged({ ownerIds: [userId] });
  return removed;
}

/** Empty Bin: every binned asset and folder the user owns, deleted for good. */
export async function emptyMediaBinForUser(userId: string) {
  const deletedAssets = await emptyAssetBinForUser(userId);
  const units = await db
    .select({ id: assetFolders.id })
    .from(assetFolders)
    .where(
      and(
        eq(assetFolders.ownerId, userId),
        eq(assetFolders.status, "trashed"),
        isNull(assetFolders.trashedViaFolderId),
      ),
    );
  const deletedFolders = await removeFolderUnits(userId, units.map((row) => row.id));
  return { deletedAssets, deletedFolders };
}

/**
 * Bin purge for folders. Runs after the asset purge, which already deleted the
 * assets binned with these folders (they share the folder's `trashed_at`).
 */
export async function purgeExpiredBinFolders(cutoff: Date) {
  const expired = await db
    .select({ id: assetFolders.id, ownerId: assetFolders.ownerId })
    .from(assetFolders)
    .where(
      and(
        eq(assetFolders.status, "trashed"),
        isNull(assetFolders.trashedViaFolderId),
        lt(assetFolders.trashedAt, cutoff),
      ),
    );

  const byOwner = new Map<string, string[]>();
  for (const row of expired) byOwner.set(row.ownerId, [...(byOwner.get(row.ownerId) ?? []), row.id]);

  let removed = 0;
  for (const [ownerId, ids] of byOwner) removed += await removeFolderUnits(ownerId, ids);
  return removed;
}

/** Folders in the Bin (not ones binned along with a parent), with what they hold. */
export async function listBinFoldersForUser(userId: string) {
  const rows = await db
    .select({
      id: assetFolders.id,
      name: assetFolders.name,
      trashedAt: assetFolders.trashedAt,
      createdAt: assetFolders.createdAt,
      // Correlated subqueries spell out their tables: Drizzle renders a
      // column reference here unqualified, which would bind to the inner table.
      assetCount: sql<number>`(select count(*)::int from assets a where a.trashed_via_folder_id = "asset_folders"."id" and a.status = 'trashed')`,
      sizeBytes: sql<number>`(select coalesce(sum(a.size_bytes), 0)::bigint from assets a where a.trashed_via_folder_id = "asset_folders"."id" and a.status = 'trashed')`,
      folderCount: sql<number>`(select count(*)::int from asset_folders sub where sub.trashed_via_folder_id = "asset_folders"."id")`,
    })
    .from(assetFolders)
    .where(
      and(
        eq(assetFolders.ownerId, userId),
        eq(assetFolders.status, "trashed"),
        isNull(assetFolders.trashedViaFolderId),
      ),
    )
    .orderBy(sql`${assetFolders.trashedAt} desc`);

  return rows.map((row) => {
    const trashedAt = row.trashedAt ?? row.createdAt;
    return {
      ...row,
      sizeBytes: Number(row.sizeBytes),
      trashedAt,
      purgeAt: binPurgeAt(trashedAt),
    };
  });
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string) {
  return uuidPattern.test(value);
}
