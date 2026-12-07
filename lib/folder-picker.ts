// The folder picker's model (components/workspace/FolderPicker.tsx): the tree
// rows it shows while browsing, and the ranked rows it shows for a search.
// Plain data in, plain data out, no React, so it is unit-testable.

import { buildFolderPaths, resolveFolderAncestry } from "@/lib/folder-paths";
import { fuzzyMatch } from "@/lib/fuzzy-match";

export type FolderPickerNode = {
  id: string;
  name: string;
  parentId: string | null;
  /** Manual order among siblings, when the folders have one. */
  sortOrder?: number;
};

export type FolderTreeRow<TFolder extends FolderPickerNode = FolderPickerNode> = {
  folder: TFolder;
  /** 0 for a top-level row. */
  depth: number;
  /** The row this one sits under in the tree, or null at the top. */
  parentId: string | null;
  hasChildren: boolean;
  expanded: boolean;
};

export type FolderSearchRow<TFolder extends FolderPickerNode = FolderPickerNode> = {
  groupId: string;
  folder: TFolder;
  /** "Food/Marinades". */
  path: string;
  /** "Food"; empty for a top-level folder. */
  parentPath: string;
  /** Matched character positions in `folder.name`, for highlighting. */
  nameIndices: number[];
  /** Matched character positions in `parentPath`. */
  parentPathIndices: number[];
  /** True when the name itself matched; false when only the full path did. */
  nameMatched: boolean;
  score: number;
};

/** The most rows a search shows. */
export const FOLDER_SEARCH_LIMIT = 50;

function compareSiblings(a: FolderPickerNode, b: FolderPickerNode): number {
  const aOrder = a.sortOrder;
  const bOrder = b.sortOrder;
  if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) return aOrder - bOrder;
  // A folder with an order goes before one without.
  if (aOrder !== undefined && bOrder === undefined) return -1;
  if (aOrder === undefined && bOrder !== undefined) return 1;
  return (
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Arranges folders as a forest. A folder whose parent is not in the list (a
 * shared folder whose parent the user cannot see) is a top-level folder. A
 * `parentId` cycle, which no folder in it can reach from the top, is broken at
 * its first folder in sibling order, which becomes top-level too; so every
 * folder appears exactly once and nothing loops.
 */
function buildForest<TFolder extends FolderPickerNode>(folders: readonly TFolder[]) {
  const byId = new Map<string, TFolder>();
  for (const folder of folders) if (!byId.has(folder.id)) byId.set(folder.id, folder);

  const roots: TFolder[] = [];
  const children = new Map<string, TFolder[]>();
  for (const folder of byId.values()) {
    const parentId = folder.parentId;
    if (parentId && parentId !== folder.id && byId.has(parentId)) {
      const siblings = children.get(parentId);
      if (siblings) siblings.push(folder);
      else children.set(parentId, [folder]);
    } else {
      roots.push(folder);
    }
  }

  const reached = new Set<string>();
  const reach = (start: TFolder) => {
    const stack = [start];
    while (stack.length > 0) {
      const folder = stack.pop()!;
      if (reached.has(folder.id)) continue;
      reached.add(folder.id);
      stack.push(...(children.get(folder.id) ?? []));
    }
  };
  roots.forEach(reach);

  // Whatever is left hangs off a cycle. Walk up from it until a folder repeats
  // (that folder is on the cycle), then lift the cycle's first folder.
  for (const start of byId.values()) {
    if (reached.has(start.id)) continue;
    const seen = new Set<string>();
    let current = start;
    while (!seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parentId!)!;
    }
    const cycle: TFolder[] = [];
    let member = current;
    do {
      cycle.push(member);
      member = byId.get(member.parentId!)!;
    } while (member.id !== current.id);
    const lifted = cycle.sort(compareSiblings)[0]!;
    // Cut the edge into it and make it top-level.
    const siblings = children.get(lifted.parentId!) ?? [];
    children.set(lifted.parentId!, siblings.filter((sibling) => sibling.id !== lifted.id));
    roots.push(lifted);
    reach(lifted);
  }

  roots.sort(compareSiblings);
  for (const siblings of children.values()) siblings.sort(compareSiblings);
  return { roots, children };
}

/**
 * The rows a browsing picker shows: top-level folders, and the children of
 * every expanded folder beneath them, depth first, in sibling order.
 */
export function folderTreeRows<TFolder extends FolderPickerNode>(
  folders: readonly TFolder[],
  expanded: ReadonlySet<string>,
): FolderTreeRow<TFolder>[] {
  const { roots, children } = buildForest(folders);
  const rows: FolderTreeRow<TFolder>[] = [];
  const emitted = new Set<string>();

  const visit = (folder: TFolder, depth: number, parentId: string | null) => {
    if (emitted.has(folder.id)) return;
    emitted.add(folder.id);
    const kids = children.get(folder.id) ?? [];
    const open = kids.length > 0 && expanded.has(folder.id);
    rows.push({ folder, depth, parentId, hasChildren: kids.length > 0, expanded: open });
    if (open) kids.forEach((kid) => visit(kid, depth + 1, folder.id));
  };
  roots.forEach((root) => visit(root, 0, null));

  return rows;
}

/**
 * The ids of a folder's ancestors, top first, not including the folder: what
 * to expand so the folder is visible. Ends at an ancestor that is not in the
 * list, or where a cycle closes.
 */
export function folderAncestorIds(folders: readonly FolderPickerNode[], folderId: string | null): string[] {
  return resolveFolderAncestry([...folders], folderId)
    .slice(0, -1)
    .map((folder) => folder.id);
}

/**
 * Ranks the folders of every group against `query`, best first, across groups.
 * A folder matches when its name or its full path ("Food/Marinades")
 * fuzzy-matches; a name match ranks above a path-only match. Ties go to the
 * shorter path, then alphabetical order. At most `limit` rows; an empty query
 * gives none.
 */
export function searchFolders<TFolder extends FolderPickerNode>(
  groups: readonly { id: string; folders: readonly TFolder[] }[],
  query: string,
  limit: number = FOLDER_SEARCH_LIMIT,
): FolderSearchRow<TFolder>[] {
  if (!query.trim()) return [];

  const rows: FolderSearchRow<TFolder>[] = [];
  for (const group of groups) {
    const paths = buildFolderPaths([...group.folders]);
    for (const folder of group.folders) {
      const path = paths.get(folder.id) ?? folder.name;
      // The path is the visible ancestors' names joined by "/", ending in the name.
      const parentPath = path.length > folder.name.length ? path.slice(0, path.length - folder.name.length - 1) : "";
      const base = { groupId: group.id, folder, path, parentPath };

      const byName = fuzzyMatch(query, folder.name);
      if (byName) {
        rows.push({ ...base, nameIndices: byName.indices, parentPathIndices: [], nameMatched: true, score: byName.score });
        continue;
      }

      const byPath = path === folder.name ? null : fuzzyMatch(query, path);
      if (byPath) {
        // Split the path's indices between the parent path and the name; the
        // "/" between them is never highlighted.
        const nameStart = path.length - folder.name.length;
        rows.push({
          ...base,
          nameIndices: byPath.indices.filter((index) => index >= nameStart).map((index) => index - nameStart),
          parentPathIndices: byPath.indices.filter((index) => index < parentPath.length),
          nameMatched: false,
          score: byPath.score,
        });
      }
    }
  }

  return rows
    .sort(
      (a, b) =>
        Number(b.nameMatched) - Number(a.nameMatched) ||
        b.score - a.score ||
        a.path.length - b.path.length ||
        a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }),
    )
    .slice(0, Math.max(0, limit));
}
