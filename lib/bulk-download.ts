/**
 * Several files downloaded one after another, as separate files (not a zip).
 * Browsers drop or merge downloads that start in the same instant, so each
 * one is triggered after a short gap; Chromium asks once to "allow multiple
 * downloads" and then lets the rest through. Pure apart from the injected
 * `trigger` and `wait`, so the ordering, progress and cancel rules are
 * unit-tested.
 */

export type BulkDownloadItem = { url: string; displayName: string };

export type BulkDownloadProgress = { done: number; total: number };

/** Gap between two downloads: long enough that none is dropped. */
export const BULK_DOWNLOAD_GAP_MS = 450;

export async function runSequentialDownloads<T extends BulkDownloadItem>(
  items: readonly T[],
  options: {
    trigger: (item: T) => void;
    wait?: (ms: number) => Promise<void>;
    gapMs?: number;
    signal?: AbortSignal;
    onProgress?: (progress: BulkDownloadProgress) => void;
  },
): Promise<{ started: number; cancelled: boolean }> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const gap = options.gapMs ?? BULK_DOWNLOAD_GAP_MS;
  const total = items.length;
  let started = 0;

  for (const item of items) {
    if (options.signal?.aborted) return { started, cancelled: true };
    if (started > 0) {
      await wait(gap);
      if (options.signal?.aborted) return { started, cancelled: true };
    }
    options.trigger(item);
    started += 1;
    options.onProgress?.({ done: started, total });
  }

  return { started, cancelled: false };
}

/** "3 files · 24.1 MB"-style counts, shared by the library and the share page. */
export function fileCountLabel(count: number) {
  return `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;
}

/**
 * Why a share-page zip didn't start. The zip route answers a failure with a
 * redirect back to the page (`?zip=<code>`), so a visitor reads a sentence on
 * the page they were on instead of landing on a bare error or a broken file.
 */
export const ZIP_NOTICES = {
  busy: "That's a lot of zips from this link in a short time. Try again in an hour, or download files one by one.",
  large: "That's too many files for one zip. Download its subfolders, or a smaller selection, instead.",
  gone: "Those files aren't available any more. They may have been moved or removed.",
} as const;

export type ZipNotice = keyof typeof ZIP_NOTICES;

export function parseZipNotice(value: unknown): ZipNotice | null {
  return typeof value === "string" && Object.hasOwn(ZIP_NOTICES, value) ? (value as ZipNotice) : null;
}
