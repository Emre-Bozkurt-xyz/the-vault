import type { QueryClient } from "@tanstack/react-query";

import { assetsBinding } from "@/lib/live/bindings/assets";
import { socialBinding } from "@/lib/live/bindings/social";
import { treeBinding } from "@/lib/live/bindings/tree";
import { subscribeLiveTopic } from "@/lib/live/bus";
import { dispatchTasksChanged } from "@/lib/workspace-toast";

/**
 * Where each live topic lands in the tab (docs/29_LIVE_UPDATES_PLAN.md §2.3).
 * Installed once by `LiveProvider`; returns the uninstaller.
 *
 * A binding either invalidates TanStack Query caches (views refetch only if
 * they are mounted and showing; hidden ones refetch when next shown) or
 * bridges into an older event a family of views already listens to. Each
 * area keeps its binding in `lib/live/bindings/<area>.ts`.
 */
export type LiveBinding = (queryClient: QueryClient) => () => void;

/** Task surfaces already refetch on `vault:tasks-changed` (docs/24 §5.4). */
const tasksBinding: LiveBinding = () =>
  subscribeLiveTopic("tasks", (ids) => {
    dispatchTasksChanged({ documentId: ids && ids.size === 1 ? [...ids][0] : null });
  });

const bindings: LiveBinding[] = [tasksBinding, treeBinding, assetsBinding, socialBinding];

export function installLiveBindings(queryClient: QueryClient): () => void {
  const uninstall = bindings.map((bind) => bind(queryClient));
  return () => {
    for (const release of uninstall) release();
  };
}
