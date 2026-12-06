import "server-only";

import { z } from "zod";

import { buildPreferences } from "@/lib/settings/preferences";
import {
  listArchivedDocumentsForUser,
  listDocumentSummariesForUser,
  listDocumentsInOwnedFoldersFromOthers,
  listSharedDocumentSummariesForUser,
  purgeExpiredArchivedDocumentsForUser,
} from "@/server/documents-data";
import { listFoldersForUser, listSharedFoldersForUser } from "@/server/folders-data";
import { listServiceGroupsForUser } from "@/server/services";
import { listUserSettings } from "@/server/user-settings";
import type {
  WorkspaceArchivedItem,
  WorkspaceDocumentItem,
  WorkspaceFolderItem,
  WorkspaceServiceItem,
  WorkspaceSharedFolderItem,
} from "@/components/workspace/workspace-types";

/**
 * The Files panel's data, one shape for every reader
 * (docs/29_LIVE_UPDATES_PLAN.md §2.5): the workspace layout's first paint
 * (`getWorkspaceData`), `GET /api/workspace/tree` and `GET
 * /api/workspace/items`. All three map the same permission-scoped listings
 * here, so an item fetched later is exactly what the snapshot would have
 * held. The browser normalizes it (`lib/live/workspace-tree.ts`).
 */
export type WorkspaceTreeLists = {
  /** The user's own documents (`role: "owner"`) and others' filed in their folders (`"editor"`). */
  owned: WorkspaceDocumentItem[];
  /** Shared directly or through a shared folder. */
  shared: WorkspaceDocumentItem[];
  /** The user's Bin. */
  archived: WorkspaceArchivedItem[];
  folders: WorkspaceFolderItem[];
  sharedFolders: WorkspaceSharedFolderItem[];
};

export type WorkspaceTreeSnapshot = WorkspaceTreeLists & {
  services: WorkspaceServiceItem[];
  /** The `workspace/pinned` setting's document ids, in order. */
  pinnedDocumentIds: string[];
};

/** Some items of the tree; `services` comes along whenever documents were asked for. */
export type WorkspaceTreeItems = WorkspaceTreeLists & {
  services?: WorkspaceServiceItem[];
};

export type WorkspaceTreeItemIds = {
  documentIds: readonly string[];
  folderIds: readonly string[];
};

/**
 * The tree's lists for `userId`, or only the items named in `only` (an id the
 * user cannot see, or that no longer exists, is simply absent).
 */
export async function loadWorkspaceTreeLists(
  userId: string,
  only?: WorkspaceTreeItemIds,
): Promise<WorkspaceTreeLists> {
  const documentFilter = only ? { ids: only.documentIds } : {};
  const folderFilter = only ? { ids: only.folderIds } : {};

  const [
    ownedDocuments,
    foreignFolderDocuments,
    sharedDocuments,
    archivedDocuments,
    folderRows,
    sharedFolderRows,
  ] = await Promise.all([
    listDocumentSummariesForUser(userId, documentFilter),
    listDocumentsInOwnedFoldersFromOthers(userId, documentFilter),
    listSharedDocumentSummariesForUser(userId, documentFilter),
    listArchivedDocumentsForUser(userId, documentFilter),
    listFoldersForUser(userId, folderFilter),
    listSharedFoldersForUser(userId, folderFilter),
  ]);

  const ownedDocs: WorkspaceDocumentItem[] = ownedDocuments.map((document) => ({
    id: document.id,
    title: document.title,
    href: `/docs/${document.id}`,
    updatedAt: document.updatedAt,
    visibility: document.visibility,
    role: "owner",
    folderId: document.folderId,
    icon: document.icon,
  }));

  // Documents collaborators created inside the user's folders. The user can edit
  // them through folder ownership, so they appear in the folder tree alongside
  // owned documents (but are not counted as "Published", which stays personal).
  const foreignFolderDocs: WorkspaceDocumentItem[] = foreignFolderDocuments.map(
    (document) => ({
      id: document.id,
      title: document.title,
      href: `/docs/${document.id}`,
      updatedAt: document.updatedAt,
      visibility: document.visibility,
      role: "editor",
      folderId: document.folderId,
      icon: document.icon,
    }),
  );

  const shared: WorkspaceDocumentItem[] = sharedDocuments.map((document) => ({
    id: document.id,
    title: document.title,
    href: `/docs/${document.id}`,
    updatedAt: document.updatedAt,
    visibility: document.visibility,
    role: document.role,
    folderId: document.folderId,
    ownerId: document.ownerId,
    ownerName: document.ownerName,
    ownerUsername: document.ownerUsername,
    viaFolderName: document.viaFolderName,
    icon: document.icon,
  }));

  const archived: WorkspaceArchivedItem[] = archivedDocuments.map((document) => ({
    id: document.id,
    title: document.title,
    // `deletedAt` is non-null by the query's filter.
    deletedAt: document.deletedAt as Date,
    updatedAt: document.updatedAt,
  }));

  const folders: WorkspaceFolderItem[] = folderRows.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    sortOrder: folder.sortOrder,
    version: folder.updatedAt.getTime(),
  }));

  const sharedFolders: WorkspaceSharedFolderItem[] = sharedFolderRows.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    ownerId: folder.ownerId,
    ownerName: folder.ownerName,
    ownerUsername: folder.ownerUsername,
    role: folder.role,
    version: folder.updatedAt.getTime(),
  }));

  return {
    owned: [...ownedDocs, ...foreignFolderDocs],
    shared,
    archived,
    folders,
    sharedFolders,
  };
}

/** The owner's public documents: the Files panel's "Published" section. */
export function publishedDocuments(owned: WorkspaceDocumentItem[]): WorkspaceDocumentItem[] {
  return owned.filter(
    (document) => document.role === "owner" && document.visibility === "public",
  );
}

/** The `workspace/pinned` setting's document ids, in order (`setPinnedDocumentsAction`). */
export function readPinnedDocumentIds(
  rows: { namespace: string; key: string; value: unknown }[],
): string[] {
  const row = rows.find((setting) => setting.namespace === "workspace" && setting.key === "pinned");
  const ids = (row?.value as { documentIds?: unknown } | undefined)?.documentIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The whole tree for `GET /api/workspace/tree`: what the workspace layout
 * renders, including the Bin purge it does first, so a refetch never brings
 * back an expired document.
 */
export async function loadWorkspaceTree(userId: string): Promise<WorkspaceTreeSnapshot> {
  const settings = await listUserSettings({ userId });
  const preferences = buildPreferences(settings);
  await purgeExpiredArchivedDocumentsForUser(userId, preferences.filesAssets.binRetentionDays);

  const [lists, services] = await Promise.all([
    loadWorkspaceTreeLists(userId),
    listServiceGroupsForUser(userId),
  ]);

  return { ...lists, services, pinnedDocumentIds: readPinnedDocumentIds(settings) };
}

/**
 * Just the named items, as the viewer sees them now, for `GET
 * /api/workspace/items`. The Services section rides along when documents were
 * asked for: a group document lives there, not in the lists, and one small
 * query is cheaper than telling group documents apart first.
 */
export async function loadWorkspaceTreeItems(
  userId: string,
  ids: WorkspaceTreeItemIds,
): Promise<WorkspaceTreeItems> {
  const [lists, services] = await Promise.all([
    loadWorkspaceTreeLists(userId, ids),
    ids.documentIds.length > 0 ? listServiceGroupsForUser(userId) : undefined,
  ]);

  return services ? { ...lists, services } : lists;
}

/** Most ids of each kind one `/api/workspace/items` request may name. */
export const maxWorkspaceTreeItemIds = 200;

const idListSchema = z.array(z.string().uuid()).max(maxWorkspaceTreeItemIds);

/**
 * Reads `?docs=<id,id>&folders=<id>` (comma-separated, repeatable) for `GET
 * /api/workspace/items`; null when anything is not a uuid or a list is too
 * long.
 */
export function parseWorkspaceTreeItemQuery(
  params: URLSearchParams,
): WorkspaceTreeItemIds | null {
  const read = (name: string) =>
    params
      .getAll(name)
      .flatMap((value) => value.split(","))
      .map((value) => value.trim())
      .filter(Boolean);
  const documentIds = idListSchema.safeParse([...new Set(read("docs"))]);
  const folderIds = idListSchema.safeParse([...new Set(read("folders"))]);

  if (!documentIds.success || !folderIds.success) return null;
  return { documentIds: documentIds.data, folderIds: folderIds.data };
}
