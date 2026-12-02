"use client";

import { useCallback, useEffect, useState } from "react";

import { fetchMissingAssets } from "@/lib/asset-restore-client";
import type { MissingAsset } from "@/lib/asset-restore";

/**
 * The signed-in user's files whose contents are gone from storage. Fetched
 * once when the library opens and again on `refresh()` (after a restore),
 * never per render: the server answers it with a full bucket listing.
 */
export function useMissingAssets() {
  const [missing, setMissing] = useState<MissingAsset[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchMissingAssets(controller.signal).then(setMissing, () => {
      // No banner when the check fails; the library works as before.
    });
    return () => controller.abort();
  }, []);

  /** Re-reads the list; resolves to it, or null when the check failed. */
  const refresh = useCallback(async () => {
    try {
      const list = await fetchMissingAssets();
      setMissing(list);
      return list;
    } catch {
      return null;
    }
  }, []);

  return { missing, refresh };
}
