import { liveKeys } from "@/lib/live/query-keys";

/**
 * The asset views' TanStack Query keys and their one fetcher
 * (docs/29_LIVE_UPDATES_PLAN.md §2.4). Every key nests under
 * `liveKeys.assets.all()`, so the `assets` binding refreshes them all with one
 * invalidation.
 */
export const assetQueryKeys = {
  all: liveKeys.assets.all,
  /** `GET /api/assets?view=summary`: the Assets side panel. */
  summary: () => [...liveKeys.assets.all(), "summary"] as const,
  /** `GET /api/assets`: the `/assets` library. */
  library: () => [...liveKeys.assets.all(), "library"] as const,
  /** `GET /api/assets?view=bin`: the Bin. */
  bin: () => [...liveKeys.assets.all(), "bin"] as const,
} as const;

export type AssetsView = "summary" | "library" | "bin";

/**
 * Fetches one view of the signed-in user's library. Throws on a failed
 * response, so TanStack keeps the data it already had.
 */
export async function fetchAssetsView<T>(view: AssetsView, signal?: AbortSignal): Promise<T> {
  const url = view === "library" ? "/api/assets" : `/api/assets?view=${view}`;
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load assets (${response.status}).`);
  return (await response.json()) as T;
}
