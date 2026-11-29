"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { downloadAsset } from "@/components/assets/asset-ui";
import {
  runSequentialDownloads,
  type BulkDownloadItem,
  type BulkDownloadProgress,
} from "@/lib/bulk-download";

export type BulkDownloadState = BulkDownloadProgress & { active: boolean };

const IDLE: BulkDownloadState = { active: false, done: 0, total: 0 };

/**
 * Downloads several files one by one (`runSequentialDownloads`), with
 * progress and a cancel. One run at a time: starting again while a run is
 * going is ignored. `onFinish` hears how it ended, for a toast or a note.
 */
export function useBulkDownload(
  onFinish?: (result: { started: number; total: number; cancelled: boolean }) => void,
) {
  const [state, setState] = useState<BulkDownloadState>(IDLE);
  const controller = useRef<AbortController | null>(null);
  const finish = useRef(onFinish);
  useEffect(() => {
    finish.current = onFinish;
  });
  // Leaving the page stops the queue.
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(async (items: readonly BulkDownloadItem[]) => {
    if (controller.current || items.length === 0) return;
    const run = new AbortController();
    controller.current = run;
    setState({ active: true, done: 0, total: items.length });
    try {
      const result = await runSequentialDownloads(items, {
        trigger: downloadAsset,
        signal: run.signal,
        onProgress: (progress) => setState({ active: true, ...progress }),
      });
      finish.current?.({ ...result, total: items.length });
    } finally {
      controller.current = null;
      setState(IDLE);
    }
  }, []);

  const cancel = useCallback(() => controller.current?.abort(), []);

  return { state, start, cancel };
}
