import type { LiveBinding } from "@/lib/live/bindings";
import { subscribeLiveTopic } from "@/lib/live/bus";
import { liveKeys } from "@/lib/live/query-keys";
import {
  patchWorkspaceTreeDocument,
  removeWorkspaceTreeDocumentLocally,
} from "@/lib/live/workspace-tree";
import {
  fetchWorkspaceTreeItems,
  maxWorkspaceTreeItemFetch,
  updateCachedWorkspaceTree,
} from "@/lib/live/workspace-tree-sync";
import {
  subscribeToWorkspaceDocumentChanges,
  subscribeToWorkspaceDocumentRemovals,
} from "@/components/workspace/workspace-events";

/**
 * The live file tree (docs/29_LIVE_UPDATES_PLAN.md §2.5).
 *
 * - `docs` / `folders` notices with ids refetch just those items and merge
 *   them; without ids (a reconnect, "everything changed") or with more than
 *   {@link maxWorkspaceTreeItemFetch} of them, the whole tree refetches.
 * - `settings` refetches the whole tree when it names a setting the tree
 *   depends on ({@link treeSettings}) or names none (a reconnect); the rest
 *   (theme, keybindings, ...) leave it alone.
 * - This tab's optimistic changes (`dispatchWorkspaceDocumentChanged` /
 *   `Removed`: a title typed, a rename, a new document, Move to Bin) patch
 *   the cache at once; the server's notice for the write then reconciles.
 *
 * Notices gather for a microtask and while a fetch runs, so a burst becomes
 * one request, and fetches never overlap.
 */
/**
 * The settings the tree is built from, as `settings` notices name them
 * (`server/user-settings-actions.ts`): the pinned documents, and the Bin
 * retention in `files-assets/defaults` (a shorter one purges documents).
 */
export const treeSettings = ["workspace/pinned", "files-assets/defaults"] as const;

export const treeBinding: LiveBinding = (queryClient) => {
  const pendingDocuments = new Set<string>();
  const pendingFolders = new Set<string>();
  let pendingWhole = false;
  let scheduled = false;
  let running = false;
  let disposed = false;

  const takeRequest = () => {
    const request = { documentIds: [...pendingDocuments], folderIds: [...pendingFolders] };
    pendingDocuments.clear();
    pendingFolders.clear();
    return request;
  };

  const drain = async () => {
    running = true;
    try {
      while (!disposed && (pendingWhole || pendingDocuments.size > 0 || pendingFolders.size > 0)) {
        if (pendingWhole || pendingDocuments.size + pendingFolders.size > maxWorkspaceTreeItemFetch) {
          pendingWhole = false;
          takeRequest();
          // A mounted tree refetches now; an unmounted one is only marked stale.
          await queryClient.invalidateQueries({
            queryKey: liveKeys.workspaceTree(),
            refetchType: "active",
          });
          continue;
        }

        const request = takeRequest();
        try {
          await fetchWorkspaceTreeItems(queryClient, request);
        } catch (error) {
          console.error("[live] could not refresh file tree items", error);
          // Stale until the next focus refetch, rather than a retry storm.
          void queryClient.invalidateQueries({
            queryKey: liveKeys.workspaceTree(),
            refetchType: "none",
          });
        }
      }
    } finally {
      running = false;
    }
  };

  const schedule = () => {
    if (scheduled || running) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!running) void drain();
    });
  };

  const collect = (pending: Set<string>) => (ids: ReadonlySet<string> | null) => {
    if (ids) for (const id of ids) pending.add(id);
    else pendingWhole = true;
    schedule();
  };

  const unsubscribe = [
    subscribeLiveTopic("docs", collect(pendingDocuments)),
    subscribeLiveTopic("folders", collect(pendingFolders)),
    subscribeLiveTopic("settings", (settings) => {
      if (settings && !treeSettings.some((setting) => settings.has(setting))) return;
      pendingWhole = true;
      schedule();
    }),
    subscribeToWorkspaceDocumentChanges((detail) => {
      updateCachedWorkspaceTree(queryClient, (tree) =>
        patchWorkspaceTreeDocument(tree, {
          id: detail.id,
          title: detail.title,
          updatedAt: detail.updatedAt,
          visibility: detail.visibility,
          role: detail.role,
          folderId: detail.folderId,
          icon: detail.icon,
        }),
      );
    }),
    subscribeToWorkspaceDocumentRemovals(({ id }) => {
      updateCachedWorkspaceTree(queryClient, (tree) => removeWorkspaceTreeDocumentLocally(tree, id));
    }),
  ];

  return () => {
    disposed = true;
    for (const off of unsubscribe) off();
  };
};
