/**
 * App updates (docs/27_DESKTOP_APP_PLAN.md §11). The shell checks in the
 * background (at launch, hourly, and when the window comes back from the tray),
 * downloads what it finds and announces it with `update-ready`, or with
 * `update-available` when the download failed (and from shells before 0.1.3,
 * which only checked at launch). A ready update also installs when Vault is
 * quit. Settings can check on demand.
 */

import { desktopInvoke, desktopListen } from "./bridge";

export interface UpdateCheckResult {
  available: boolean;
  version: string | null;
  notes: string | null;
  error: string | null;
}

export const UPDATE_AVAILABLE_EVENT = "update-available";
export const UPDATE_READY_EVENT = "update-ready";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Resolves null outside the shell (or when the call itself failed). */
export async function checkForUpdate(): Promise<UpdateCheckResult | null> {
  const raw = await desktopInvoke<Partial<UpdateCheckResult>>("update_check");
  if (!raw || typeof raw !== "object") return null;
  return {
    available: raw.available === true,
    version: text(raw.version),
    notes: text(raw.notes),
    error: text(raw.error),
  };
}

/** Installs (downloading first unless the shell already has it) and restarts. May never return. */
export const installUpdate = () => desktopInvoke<null>("update_install");

export function onUpdateAvailable(handler: (version: string) => void): () => void {
  return desktopListen<{ version?: unknown }>(UPDATE_AVAILABLE_EVENT, (payload) => {
    const version = text(payload?.version);
    if (version) handler(version);
  });
}

/** A new version is downloaded and verified: restarting installs it. */
export function onUpdateReady(handler: (version: string) => void): () => void {
  return desktopListen<{ version?: unknown }>(UPDATE_READY_EVENT, (payload) => {
    const version = text(payload?.version);
    if (version) handler(version);
  });
}
