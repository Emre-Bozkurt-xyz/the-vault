"use client";

import { useEffect } from "react";

import { installUpdate, onUpdateAvailable } from "@/lib/desktop/updates";
import { showWorkspaceToast } from "@/lib/workspace-toast";

// Once per app run: the shell checks once at launch, but a page reload in the
// same run would otherwise ask again after the user dismissed it.
const SHOWN_KEY = "vault:desktop-update-prompted";

function alreadyPrompted(): boolean {
  try {
    return window.sessionStorage.getItem(SHOWN_KEY) === "1";
  } catch {
    return false;
  }
}

function markPrompted() {
  try {
    window.sessionStorage.setItem(SHOWN_KEY, "1");
  } catch {
    // Falls back to the in-memory flag below.
  }
}

let promptedThisLoad = false;

/**
 * "Vault 0.2.0 is available" with an Install and restart action
 * (docs/27_DESKTOP_APP_PLAN.md §11): one quiet toast when the shell's launch
 * check finds an update. Mounted by the root layout; nothing happens outside
 * the desktop app.
 */
export function DesktopUpdatePrompt() {
  useEffect(
    () =>
      onUpdateAvailable((version) => {
        if (promptedThisLoad || alreadyPrompted()) return;
        promptedThisLoad = true;
        markPrompted();
        showWorkspaceToast({
          message: `Vault ${version} is available`,
          durationMs: 20000,
          action: {
            label: "Install and restart",
            run: async () => {
              await installUpdate();
              // Only reached when the shell did not restart: the install failed.
              showWorkspaceToast({
                message: "The update didn't install. Try again from Settings > Desktop app.",
                tone: "error",
              });
            },
          },
        });
      }),
    [],
  );

  return null;
}
