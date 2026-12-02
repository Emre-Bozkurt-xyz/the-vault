"use client";

import { useEffect } from "react";

import { installUpdate, onUpdateAvailable, onUpdateReady } from "@/lib/desktop/updates";
import { showWorkspaceToast } from "@/lib/workspace-toast";

// What this app run has already shown ("ready:0.1.3"): the shell announces a
// version once per run, but a page reload would otherwise show it again after
// the user dismissed it.
const SHOWN_KEY = "vault:desktop-update-prompted";

let shownThisLoad: string | null = null;

function alreadyShown(key: string): boolean {
  if (shownThisLoad === key) return true;
  try {
    return window.sessionStorage.getItem(SHOWN_KEY) === key;
  } catch {
    return false;
  }
}

function markShown(key: string) {
  shownThisLoad = key;
  try {
    window.sessionStorage.setItem(SHOWN_KEY, key);
  } catch {
    // The in-memory flag above still covers this page load.
  }
}

async function install() {
  await installUpdate();
  // Only reached when the shell did not restart: the install failed.
  showWorkspaceToast({
    message: "The update didn't install. Try again from Settings > Desktop app.",
    tone: "error",
  });
}

/**
 * The update toast (docs/27_DESKTOP_APP_PLAN.md §11). Usually the shell has
 * already downloaded the new version ("update-ready"): "Vault 0.2.0 is ready"
 * with Restart to update, and it installs by itself when Vault is quit. If the
 * download failed, or the shell predates background downloads, it is
 * "available" with Install and restart. Mounted by the root layout; nothing
 * happens outside the desktop app.
 */
export function DesktopUpdatePrompt() {
  useEffect(() => {
    const stopReady = onUpdateReady((version) => {
      const key = `ready:${version}`;
      if (alreadyShown(key)) return;
      markShown(key);
      showWorkspaceToast({
        message: `Vault ${version} is ready. It installs when you quit Vault, or restart now.`,
        durationMs: 30000,
        action: { label: "Restart to update", run: install },
      });
    });
    const stopAvailable = onUpdateAvailable((version) => {
      // A version already announced as ready needs no second toast.
      if (alreadyShown(`ready:${version}`)) return;
      const key = `available:${version}`;
      if (alreadyShown(key)) return;
      markShown(key);
      showWorkspaceToast({
        message: `Vault ${version} is available`,
        durationMs: 20000,
        action: { label: "Install and restart", run: install },
      });
    });
    return () => {
      stopReady();
      stopAvailable();
    };
  }, []);

  return null;
}
