"use client";

import { useEffect } from "react";

import { foldDownload, onDownloadFinished, revealDownload, type DownloadGroup } from "@/lib/desktop/downloads";
import { showWorkspaceToast } from "@/lib/workspace-toast";

/**
 * Tells the user where a download went (docs/27_DESKTOP_APP_PLAN.md §10). The
 * shell saves files straight into Downloads without asking, so this toast is
 * the only feedback. A bulk download finishes file by file; events close
 * together fold into one toast whose count keeps growing. Mounted by the root
 * layout so share and public pages get it too; does nothing outside the
 * desktop app (the bridge never delivers an event there).
 */
export function DesktopDownloadToasts() {
  useEffect(() => {
    let group: DownloadGroup | null = null;
    return onDownloadFinished((event) => {
      const next = foldDownload(group, event, Date.now());
      group = next.group;
      const { message, tone, revealId } = next.toast;
      showWorkspaceToast({
        message,
        tone,
        durationMs: 8000,
        action: revealId
          ? { label: "Show in folder", run: () => void revealDownload(revealId) }
          : undefined,
      });
    });
  }, []);

  return null;
}
