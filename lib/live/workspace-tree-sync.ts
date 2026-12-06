import type { QueryClient } from "@tanstack/react-query";

import { liveKeys } from "@/lib/live/query-keys";
import {
  mergeWorkspaceTreeItems,
  normalizeWorkspaceTree,
  replaceWorkspaceTree,
  type WorkspaceTree,
  type WorkspaceTreeListsInput,
  type WorkspaceTreeRequest,
  type WorkspaceTreeSnapshotInput,
} from "@/lib/live/workspace-tree";

/**
 * The browser's reads of the live file tree (docs/29_LIVE_UPDATES_PLAN.md
 * §2.5): the whole tree (`/api/workspace/tree`, the tree query's `queryFn`)
 * and some of its items (`/api/workspace/items`, after a notice with ids).
 *
 * Every read runs through one queue, so responses land in the order they
 * were asked for: an older whole-tree response can never land after a newer
 * item and undo it. The records' version guard covers the rest (the layout's
 * server-rendered snapshot, which arrives outside the queue).
 */

/** More ids than this in one go refetch the whole tree instead. */
export const maxWorkspaceTreeItemFetch = 50;

let tail: Promise<unknown> = Promise.resolve();

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.catch(() => undefined);
  return run;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

/** The tree query's `queryFn`: the whole tree, merged over what the cache holds. */
export function fetchWorkspaceTree(queryClient: QueryClient): Promise<WorkspaceTree> {
  return serial(async () => {
    const next = normalizeWorkspaceTree(
      await getJson<WorkspaceTreeSnapshotInput>("/api/workspace/tree"),
    );
    return replaceWorkspaceTree(
      queryClient.getQueryData<WorkspaceTree>(liveKeys.workspaceTree()),
      next,
    );
  });
}

/**
 * Refetches just these documents and folders and merges them in: returned
 * items are upserted, missing ones removed. A no-op while no tree is cached
 * (no Files panel mounted yet; it will load fresh).
 */
export function fetchWorkspaceTreeItems(
  queryClient: QueryClient,
  request: WorkspaceTreeRequest,
): Promise<void> {
  return serial(async () => {
    const key = liveKeys.workspaceTree();
    if (!queryClient.getQueryData(key)) return;
    if (request.documentIds.length === 0 && request.folderIds.length === 0) return;

    const params = new URLSearchParams();
    if (request.documentIds.length) params.set("docs", request.documentIds.join(","));
    if (request.folderIds.length) params.set("folders", request.folderIds.join(","));
    const response = await getJson<WorkspaceTreeListsInput>(`/api/workspace/items?${params}`);

    queryClient.setQueryData<WorkspaceTree>(key, (current) =>
      current ? mergeWorkspaceTreeItems(current, request, response) : current,
    );
  });
}

/** Applies a local, synchronous change to the cached tree (if there is one). */
export function updateCachedWorkspaceTree(
  queryClient: QueryClient,
  update: (tree: WorkspaceTree) => WorkspaceTree,
): void {
  queryClient.setQueryData<WorkspaceTree>(liveKeys.workspaceTree(), (current) =>
    current ? update(current) : current,
  );
}
