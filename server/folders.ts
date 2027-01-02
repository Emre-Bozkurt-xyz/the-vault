"use server";

import {
  and,
  eq,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";

import { db } from "@/db";
import { documents, folderPermissions, folders, users } from "@/db/schema";
import { normalizeTagList } from "@/lib/content-metadata";
import { buildFolderPaths } from "@/lib/folder-paths";
import { resolveInheritedTagsForFolder } from "@/lib/folder-tags";
import { requireActiveUser } from "@/server/authz";
import {
  listFriendsForUser,
} from "@/server/friends-data";
import {
  createFolderForUser,
  listFoldersForUser,
  listSharedFoldersForUser,
  moveDocumentToFolderForUser,
  resyncDocumentTags,
} from "@/server/folders-data";
import { notifyCollabAccessChanged } from "@/server/collab-access-events";
import {
  folderAudienceBefore,
  publishDocumentsChanged,
  publishFoldersChanged,
} from "@/server/workspace-tree-live";

const folderIdSchema = z.string().uuid();
const folderNameSchema = z.string().trim().min(1, "Name is required").max(120);
const folderShareSchema = z.object({
  folderId: folderIdSchema,
  userId: z.string().uuid().optional().or(z.literal("")),
  query: z.string().trim().max(120).optional().or(z.literal("")),
  role: z.enum(["viewer", "editor"]),
});
const folderCollaboratorSchema = z.object({
  folderId: folderIdSchema,
  userId: z.string().uuid(),
});
const updateFolderCollaboratorSchema = folderCollaboratorSchema.extend({
  role: z.enum(["viewer", "editor"]),
});
const folderDefaultTagsSchema = z.object({
  folderId: folderIdSchema,
  // Free text from the same space-separated tag field the Properties panel
  // uses; `normalizeTagList` is what actually decides the stored slugs and caps
  // how many survive.
  tags: z.string().max(2000).optional().or(z.literal("")),
});
const optionalFolderIdSchema = z
  .union([folderIdSchema, z.literal(""), z.null(), z.undefined()])
  .transform((value) => (value ? value : null));

/**
 * Re-renders the workspace for a change the open page shows itself (a
 * document's folder breadcrumb, its inherited tags). The file tree does not
 * need it: it hears every folder write live (docs/29_LIVE_UPDATES_PLAN.md).
 */
function revalidateWorkspace() {
  revalidatePath("/", "layout");
}

/**
 * Tells the live file tree that a folder's subtree changed for everyone who
 * can see it, plus `users` (who could until now): the folders themselves and
 * the documents filed in them, whose inherited role and "via" folder follow
 * the folder.
 */
async function publishFolderSubtreeChanged(
  folderIds: string[],
  users: readonly string[] = [],
) {
  const documentIds = await listDocumentIdsUnderFolders(folderIds);
  await publishFoldersChanged(folderIds, { users });
  await publishDocumentsChanged(documentIds, { users });
}

/**
 * Folders a user can reach through a folder share: every folder directly shared
 * with them plus all descendants, annotated with the folder owner. The client
 * renders these as a navigable read-only tree under "Shared with me", treating a
 * folder whose parent is not itself accessible as a top-level entry.
 */

/**
 * The display path of a folder ("Work/Specs"), for the editor breadcrumb and the
 * tab hover hint. Resolved only against folders the signed-in user can already
 * see — owned plus shared — so a folder outside their reach yields `null` rather
 * than leaking a name. `null` is also the honest answer for a document sitting
 * at the vault root.
 */
export async function getFolderPathForUser(folderId: string | null | undefined) {
  if (!folderId) {
    return null;
  }

  const user = await requireActiveUser();
  const [owned, shared] = await Promise.all([
    listFoldersForUser(user.id),
    listSharedFoldersForUser(user.id),
  ]);

  return buildFolderPaths([...owned, ...shared]).get(folderId) ?? null;
}

/** Ensures the folder exists, is live, and is owned by the user. */
async function requireOwnedFolder(userId: string, folderId: string) {
  const [folder] = await db
    .select({ id: folders.id })
    .from(folders)
    .where(
      and(
        eq(folders.id, folderId),
        eq(folders.ownerId, userId),
        isNull(folders.deletedAt),
      ),
    )
    .limit(1);

  if (!folder) {
    notFound();
  }

  return folder;
}

export async function createFolderAction(formData: FormData): Promise<{ id: string }> {
  const user = await requireActiveUser();
  const name = folderNameSchema.parse(formData.get("name"));
  const parentId = optionalFolderIdSchema.parse(formData.get("parentId"));
  const created = await createFolderForUser(user.id, { name, parentId });

  if (!created) {
    notFound();
  }

  // The file tree hears about it live; the caller shows it at once.
  return created;
}

export async function renameFolderAction(formData: FormData) {
  const user = await requireActiveUser();
  const folderId = folderIdSchema.parse(formData.get("folderId"));
  const name = folderNameSchema.parse(formData.get("name"));

  await requireOwnedFolder(user.id, folderId);

  await db
    .update(folders)
    .set({ name, updatedAt: sql`now()` })
    .where(and(eq(folders.id, folderId), eq(folders.ownerId, user.id)));

  // Shared documents beneath carry the name of the folder they came through.
  await publishFolderSubtreeChanged(await collectFolderSubtree(user.id, folderId));
  revalidateWorkspace();
}

export async function deleteFolderAction(formData: FormData) {
  const user = await requireActiveUser();
  const folderId = folderIdSchema.parse(formData.get("folderId"));

  await requireOwnedFolder(user.id, folderId);

  // Soft-delete the folder and its whole subtree, and unfile any documents that
  // lived inside it (rather than deleting them) so nothing is lost.
  const subtree = await collectFolderSubtree(user.id, folderId);

  if (subtree.length === 0) {
    return;
  }

  // Collected before the unfiling, because afterwards these documents have no
  // folder to look them up by.
  const unfiledDocumentIds = await listDocumentIdsUnderFolders(subtree);
  // Everyone who reaches the subtree now; afterwards the resolver finds only
  // the deleted folders' owner and the unfiled documents' own people.
  const audience = await folderAudienceBefore(subtree);

  await db.transaction(async (tx) => {
    await tx
      .update(documents)
      .set({ folderId: null, updatedAt: sql`now()` })
      .where(inArray(documents.folderId, subtree));

    await tx
      .update(folders)
      .set({ deletedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(inArray(folders.id, subtree), isNull(folders.deletedAt)));
  });

  // Unfiled documents lose the access the folder's collaborators inherited.
  await notifyCollabAccessChanged({ documentIds: unfiledDocumentIds });
  await publishFoldersChanged(subtree, { users: audience });
  await publishDocumentsChanged(unfiledDocumentIds, { users: audience });
  // Unfiled documents keep their own frontmatter tags and lose the folder's.
  await resyncDocumentTags(unfiledDocumentIds);

  revalidateWorkspace();
}

export async function moveFolderAction(formData: FormData) {
  const user = await requireActiveUser();
  const folderId = folderIdSchema.parse(formData.get("folderId"));
  const parentId = optionalFolderIdSchema.parse(formData.get("parentId"));

  await requireOwnedFolder(user.id, folderId);

  if (parentId) {
    await requireOwnedFolder(user.id, parentId);

    // Prevent cycles: the new parent cannot be the folder itself or any of its
    // descendants.
    const subtree = await collectFolderSubtree(user.id, folderId);

    if (subtree.includes(parentId)) {
      notFound();
    }
  }

  // Holders of a share on the old ancestor chain lose the subtree.
  const audience = await folderAudienceBefore([folderId]);

  await db
    .update(folders)
    .set({ parentId, updatedAt: sql`now()` })
    .where(and(eq(folders.id, folderId), eq(folders.ownerId, user.id)));

  // The subtree now sits under a different ancestor chain, so everything in it
  // inherits a different tag set, and different folder collaborators.
  const movedFolderIds = await collectFolderSubtree(user.id, folderId);
  const movedDocumentIds = await listDocumentIdsUnderFolders(movedFolderIds);
  await notifyCollabAccessChanged({ documentIds: movedDocumentIds });
  await publishFoldersChanged(movedFolderIds, { users: audience });
  await publishDocumentsChanged(movedDocumentIds, { users: audience });
  await resyncDocumentTags(movedDocumentIds);

  revalidateWorkspace();
}

export async function moveDocumentToFolderAction(formData: FormData) {
  const user = await requireActiveUser();
  const documentId = folderIdSchema.parse(formData.get("documentId"));
  const folderId = optionalFolderIdSchema.parse(formData.get("folderId"));

  // Filing into a folder requires edit rights on that folder (owner or folder
  // editor). Unfiling (folderId null) only needs document edit rights.
  if (!(await moveDocumentToFolderForUser(user.id, documentId, folderId))) {
    notFound();
  }

  revalidateWorkspace();
}

/**
 * Sets a folder's default tags — the tags every document inside it, subfolders
 * included, inherits (see `lib/folder-tags.ts`). Owner-only, because folder
 * editors can file documents into the folder but do not get to decide how the
 * owner's whole subtree is tagged.
 */
export async function updateFolderDefaultTagsAction(formData: FormData) {
  const user = await requireActiveUser();
  const input = folderDefaultTagsSchema.parse({
    folderId: formData.get("folderId"),
    tags: formData.get("tags"),
  });

  await requireOwnedFolder(user.id, input.folderId);

  await db
    .update(folders)
    .set({
      defaultTags: normalizeTagList(input.tags ?? ""),
      updatedAt: sql`now()`,
    })
    .where(and(eq(folders.id, input.folderId), eq(folders.ownerId, user.id)));

  await resyncDocumentTags(
    await listDocumentIdsUnderFolders(
      await collectFolderSubtree(user.id, input.folderId),
    ),
  );

  revalidateWorkspace();
}

/** Gives one person a role; sharing again changes it. Returns what to tell the owner when it can't. */
export async function shareFolderAction(formData: FormData): Promise<{ error: string | null }> {
  const user = await requireActiveUser();
  const input = folderShareSchema.parse({
    folderId: formData.get("folderId"),
    // One of the two; a field left out reads as null, which isn't "optional".
    userId: formData.get("userId") ?? undefined,
    query: formData.get("query") ?? undefined,
    role: formData.get("role"),
  });

  // Only the folder owner can share it.
  await requireOwnedFolder(user.id, input.folderId);

  const query = input.query?.trim() ?? "";
  const normalizedQuery = query.toLowerCase().replace(/^@/, "");
  const [targetUser] = input.userId
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1)
    : await db
        .select({ id: users.id })
        .from(users)
        .where(
          or(
            eq(users.email, query.toLowerCase()),
            eq(users.username, normalizedQuery),
          ),
        )
        .limit(1);

  if (!targetUser) {
    return { error: "No Vault user with that name or email." };
  }
  if (targetUser.id === user.id) {
    return { error: "This folder is already yours." };
  }

  await db
    .insert(folderPermissions)
    .values({
      folderId: input.folderId,
      userId: targetUser.id,
      role: input.role,
    })
    .onConflictDoUpdate({
      target: [folderPermissions.folderId, folderPermissions.userId],
      set: { role: input.role, updatedAt: sql`now()` },
    });

  await publishFolderSubtreeChanged(
    await collectFolderSubtree(user.id, input.folderId),
    [targetUser.id],
  );
  return { error: null };
}

export async function updateFolderCollaboratorRoleAction(formData: FormData) {
  const user = await requireActiveUser();
  const input = updateFolderCollaboratorSchema.parse({
    folderId: formData.get("folderId"),
    userId: formData.get("userId"),
    role: formData.get("role"),
  });

  await requireOwnedFolder(user.id, input.folderId);

  await db
    .update(folderPermissions)
    .set({ role: input.role, updatedAt: sql`now()` })
    .where(
      and(
        eq(folderPermissions.folderId, input.folderId),
        eq(folderPermissions.userId, input.userId),
      ),
    );

  await notifyCollabAccessChanged({ userId: input.userId });
  await publishFolderSubtreeChanged(
    await collectFolderSubtree(user.id, input.folderId),
    [input.userId],
  );
}

export async function removeFolderCollaboratorAction(formData: FormData) {
  const user = await requireActiveUser();
  const input = folderCollaboratorSchema.parse({
    folderId: formData.get("folderId"),
    userId: formData.get("userId"),
  });

  await requireOwnedFolder(user.id, input.folderId);

  await db
    .delete(folderPermissions)
    .where(
      and(
        eq(folderPermissions.folderId, input.folderId),
        eq(folderPermissions.userId, input.userId),
      ),
    );

  await notifyCollabAccessChanged({ userId: input.userId });
  // The resolver runs after the delete and no longer finds them: name them.
  await publishFolderSubtreeChanged(
    await collectFolderSubtree(user.id, input.folderId),
    [input.userId],
  );
}

/**
 * Loads everything the folder settings dialog shows — default tags (own and
 * inherited) plus the share roster. Returns null when the caller does not own
 * the folder, so a folder editor gets an empty dialog rather than a view of the
 * owner's collaborator list.
 */
export async function getFolderSettingsData(folderId: string) {
  const user = await requireActiveUser();
  const parsed = folderIdSchema.safeParse(folderId);

  if (!parsed.success) {
    return null;
  }

  const [folder] = await db
    .select({
      id: folders.id,
      name: folders.name,
      defaultTags: folders.defaultTags,
    })
    .from(folders)
    .where(
      and(
        eq(folders.id, parsed.data),
        eq(folders.ownerId, user.id),
        isNull(folders.deletedAt),
      ),
    )
    .limit(1);

  if (!folder) {
    return null;
  }

  const [collaborators, friends, inheritedTags] = await Promise.all([
    db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        image: users.image,
        role: folderPermissions.role,
      })
      .from(folderPermissions)
      .innerJoin(users, eq(folderPermissions.userId, users.id))
      .where(eq(folderPermissions.folderId, parsed.data))
      .orderBy(users.email),
    listFriendsForUser(user.id),
    resolveInheritedTagsForFolder(parsed.data),
  ]);

  return {
    folderId: folder.id,
    folderName: folder.name,
    defaultTags: normalizeTagList(folder.defaultTags),
    inheritedTags,
    collaborators,
    friends,
  };
}

/** Live document ids filed directly into any of the given folders. */
async function listDocumentIdsUnderFolders(folderIds: string[]) {
  if (folderIds.length === 0) {
    return [];
  }

  const rows = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(inArray(documents.folderId, folderIds), isNull(documents.deletedAt)),
    );

  return rows.map((row) => row.id);
}

/**
 * Returns the ids of a folder and all of its descendants (the folder first).
 * Scoped to the owner so the recursion can never escape the user's own tree.
 */
async function collectFolderSubtree(userId: string, folderId: string) {
  const rows = await db.execute<{ id: string }>(sql`
    with recursive subtree as (
      select id
      from folders
      where id = ${folderId} and owner_id = ${userId} and deleted_at is null
      union all
      select f.id
      from folders f
      join subtree s on f.parent_id = s.id
      where f.owner_id = ${userId} and f.deleted_at is null
    )
    select id from subtree
  `);

  return rows.map((row) => row.id);
}
