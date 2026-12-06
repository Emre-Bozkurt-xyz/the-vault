/**
 * TanStack Query keys for live data (docs/29_LIVE_UPDATES_PLAN.md §2.4). Every
 * live view and every binding in `lib/live/bindings.ts` names its cache
 * through here, so an invalidation can never miss a view by a typo.
 */
export const liveKeys = {
  /** The Files panel's normalized document/folder tree. */
  workspaceTree: () => ["workspace", "tree"] as const,
  /** Everything about the asset library; narrower keys nest under it. */
  assets: {
    all: () => ["assets"] as const,
  },
  /** Public documents (gallery panel, search panel's public group, /gallery). */
  publicDocuments: () => ["public-documents"] as const,
  friends: () => ["friends"] as const,
} as const;
