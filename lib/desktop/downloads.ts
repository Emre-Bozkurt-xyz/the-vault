/**
 * Downloads (docs/27_DESKTOP_APP_PLAN.md §10). The shell saves every download
 * straight into the Downloads folder; the page only reports it. Finished files
 * that arrive close together (a bulk download) collapse into one toast.
 */

import { desktopInvoke, desktopListen } from "./bridge";

export interface DownloadFinished {
  id: string;
  fileName: string;
  success: boolean;
}

export const DOWNLOAD_STARTED_EVENT = "download-started";
export const DOWNLOAD_FINISHED_EVENT = "download-finished";

/** Finished downloads closer together than this belong to one toast. */
export const DOWNLOAD_COALESCE_MS = 1500;

/** Shows that file in Explorer. Only ids from this session work. */
export const revealDownload = (id: string) => desktopInvoke<void>("download_reveal", { id });

export function onDownloadFinished(handler: (event: DownloadFinished) => void): () => void {
  return desktopListen<Partial<DownloadFinished>>(DOWNLOAD_FINISHED_EVENT, (payload) => {
    if (!payload || typeof payload.id !== "string") return;
    handler({
      id: payload.id,
      fileName: typeof payload.fileName === "string" ? payload.fileName : "",
      success: payload.success === true,
    });
  });
}

/** The run of successful downloads currently summarised by one toast. */
export interface DownloadGroup {
  count: number;
  /** The most recent one: what "Show in folder" reveals. */
  last: { id: string; fileName: string };
  lastAt: number;
}

export interface DownloadToast {
  message: string;
  tone: "default" | "error";
  /** The download "Show in folder" reveals; null when there is nothing to show. */
  revealId: string | null;
}

/**
 * Pure: folds one finished download into the running group and says what the
 * toast should now read. A success within `DOWNLOAD_COALESCE_MS` of the
 * previous one extends the group; anything else starts a new one. A failure is
 * reported on its own and ends the group.
 */
export function foldDownload(
  group: DownloadGroup | null,
  event: DownloadFinished,
  now: number,
): { group: DownloadGroup | null; toast: DownloadToast } {
  const name = event.fileName.trim() || "file";
  if (!event.success) {
    return {
      group: null,
      toast: { message: `Couldn't download ${name}`, tone: "error", revealId: null },
    };
  }

  const joins = group !== null && now - group.lastAt <= DOWNLOAD_COALESCE_MS;
  const next: DownloadGroup = {
    count: joins ? group.count + 1 : 1,
    last: { id: event.id, fileName: name },
    lastAt: now,
  };
  const message =
    next.count === 1 ? `Saved to Downloads: ${name}` : `${next.count} files saved to Downloads`;
  return { group: next, toast: { message, tone: "default", revealId: event.id } };
}
