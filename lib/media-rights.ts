import type { FolderNode, SharedFolderRole } from "@/lib/asset-folders";

/**
 * What the viewer may do with each item of the media library, which mixes
 * their own files with folders other people share with them (docs/39). Only
 * for deciding what to show: the server checks every change itself
 * (`server/asset-folder-access.ts`).
 */

/** A folder as the library lists it. */
export type LibraryFolderNode = FolderNode & {
  /** The viewer's role; absent on their own folders. */
  role?: SharedFolderRole;
  /** Whose it is; absent on their own folders. */
  ownerName?: string;
};

export type ItemRights = {
  /** Rename, move, bin, and edit details. */
  edit: boolean;
  /** Share it, or embed it in documents: the owner's alone. */
  own: boolean;
};

const OWNER: ItemRights = { edit: true, own: true };

type FolderIndex<T extends LibraryFolderNode> = ReadonlyMap<string, T>;

/** Whether files and folders can be added to a folder (null = the viewer's own root). */
export function canAddTo(folder: LibraryFolderNode | null) {
  return folder?.role !== "viewer";
}

/** A file's rights come from the folder it is in. */
export function assetRights<T extends LibraryFolderNode>(
  asset: { folderId: string | null },
  folders: FolderIndex<T>,
): ItemRights {
  const role = asset.folderId ? folders.get(asset.folderId)?.role : undefined;
  return role ? { edit: role === "editor", own: false } : OWNER;
}

/**
 * A folder is an item of the folder around it, so changing it needs that one's
 * role: the folder that was shared itself (no parent here) is its owner's.
 */
export function folderRights<T extends LibraryFolderNode>(folder: T, folders: FolderIndex<T>): ItemRights {
  if (!folder.role) return OWNER;
  const parent = folder.parentId ? folders.get(folder.parentId) : undefined;
  return { edit: parent?.role === "editor", own: false };
}

/** A folder someone shared with the viewer, as opposed to one inside it. */
export function isSharedRoot(folder: LibraryFolderNode) {
  return folder.role !== undefined && folder.parentId === null;
}

/**
 * Where items in `folderId` can be moved: their own library, or the same
 * shared folder. `includesRoot`: "All files" is one too.
 */
export function moveDestinations<T extends LibraryFolderNode>(
  folders: readonly T[],
  folderId: string | null,
): { folders: T[]; includesRoot: boolean } {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const rootOf = (id: string) => {
    let current = byId.get(id);
    for (let steps = 0; current?.parentId && steps < folders.length; steps += 1) {
      const parent = byId.get(current.parentId);
      if (!parent) break;
      current = parent;
    }
    return current?.id;
  };

  if (!folderId || !byId.get(folderId)?.role) {
    return { folders: folders.filter((folder) => !folder.role), includesRoot: true };
  }
  const root = rootOf(folderId);
  return { folders: folders.filter((folder) => folder.role && rootOf(folder.id) === root), includesRoot: false };
}

/**
 * Who can see one of the viewer's own items, in a few words. `through` names
 * the nearest folder around it that is shared, which shares the item too.
 */
export function describeSharing(shared: {
  people?: boolean;
  link?: boolean;
  listed?: boolean;
  through?: string | null;
}) {
  const parts = [
    shared.people ? "People you chose" : null,
    shared.link ? "Anyone with the link" : null,
    shared.listed ? "Public gallery" : null,
    shared.through ? `Through “${shared.through}”` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(" · ") : "Private";
}
