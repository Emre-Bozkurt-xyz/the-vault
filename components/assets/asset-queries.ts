"use client";

import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useState, type SetStateAction } from "react";

import type { BinAssetItem, BinFolderItem } from "@/components/assets/AssetBinClient";
import type { AssetLibraryItem } from "@/components/assets/AssetLibraryClient";
import type { MediaFolder } from "@/components/assets/folder-actions";
import type { FolderNode } from "@/lib/asset-folders";
import type { LibraryFolderNode } from "@/lib/media-rights";
import { assetQueryKeys, fetchAssetsView } from "@/lib/live/assets-queries";

/**
 * The asset views on the live query cache (docs/29_LIVE_UPDATES_PLAN.md,
 * step 4). Each view is one TanStack query under `liveKeys.assets.all()`;
 * `lib/live/bindings/assets.ts` refreshes them when anything about the
 * user's assets changes, here or elsewhere. Optimistic edits write the cache
 * through the setters below, and the next refresh confirms or corrects them.
 */

export type AssetStorage = {
  usedBytes: number;
  quotaBytes: number;
  unrestrictedUploadsAllowed: boolean;
};

/** `GET /api/assets?view=summary`. */
export type AssetsSummary = {
  counts: { all: number };
  binCount?: number;
  sharedCount?: number;
  folders?: FolderNode[];
  /** Folders other people share with the user. */
  sharedFolders?: LibraryFolderNode[];
  storage?: AssetStorage;
};

/** `GET /api/assets`. */
export type AssetLibraryData = {
  /** The user's own, and those other people share with them (docs/39). */
  assets: AssetLibraryItem[];
  folders: MediaFolder[];
  /** The user's folders and files with a working share link, and folders shared with people. */
  shared: { folderIds: string[]; assetIds: string[]; peopleFolderIds: string[] };
  storage: AssetStorage;
};

/** `GET /api/assets?view=bin`. */
export type AssetBinData = {
  assets: BinAssetItem[];
  folders: BinFolderItem[];
};

/**
 * The side panel's counts, folders and storage. `enabled: false` while the
 * panel is collapsed: it keeps what it has, a change only marks it stale, and
 * it loads once when the panel is shown again.
 */
export function useAssetsSummary(enabled: boolean) {
  return useQuery({
    queryKey: assetQueryKeys.summary(),
    queryFn: ({ signal }) => fetchAssetsView<AssetsSummary>("summary", signal),
    enabled,
  });
}

const LIBRARY_KEY = assetQueryKeys.library();
const BIN_KEY = assetQueryKeys.bin();

/**
 * The library, seeded with the server-rendered first paint. When the cache
 * already holds it (an earlier visit in this tab), the cache wins: live
 * notices kept it current, or marked it stale so it refetches now.
 * `setField` is a stable, `useState`-style setter for optimistic edits.
 */
export function useAssetLibrary(initial: AssetLibraryData) {
  const [seededAt] = useState(() => Date.now());
  const query = useQuery({
    queryKey: LIBRARY_KEY,
    queryFn: ({ signal }) => fetchAssetsView<AssetLibraryData>("library", signal),
    initialData: initial,
    initialDataUpdatedAt: seededAt,
  });
  return { data: query.data, setField: useCacheSetter<AssetLibraryData>(LIBRARY_KEY) };
}

/** The Bin, seeded like the library. */
export function useAssetBin(initial: AssetBinData) {
  const [seededAt] = useState(() => Date.now());
  const query = useQuery({
    queryKey: BIN_KEY,
    queryFn: ({ signal }) => fetchAssetsView<AssetBinData>("bin", signal),
    initialData: initial,
    initialDataUpdatedAt: seededAt,
  });
  return { data: query.data, setField: useCacheSetter<AssetBinData>(BIN_KEY) };
}

/**
 * Writes one field of a cached view (a binned file leaves the grid before the
 * refresh says so). The next refresh replaces it with the server's answer.
 */
function useCacheSetter<T extends object>(queryKey: QueryKey) {
  const queryClient = useQueryClient();
  return useCallback(
    <K extends keyof T>(field: K, next: SetStateAction<T[K]>) => {
      queryClient.setQueryData<T>(queryKey, (current) => {
        if (!current) return current;
        const value =
          typeof next === "function" ? (next as (previous: T[K]) => T[K])(current[field]) : next;
        return { ...current, [field]: value };
      });
    },
    [queryClient, queryKey],
  );
}
