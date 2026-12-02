/**
 * App updates (docs/27_DESKTOP_APP_PLAN.md §11). The shell checks on launch and
 * announces a find with `update-available`; Settings can also ask on demand.
 */

import { desktopInvoke, desktopListen } from "./bridge";

export interface UpdateCheckResult {
  available: boolean;
  version: string | null;
  notes: string | null;
  error: string | null;
}

export const UPDATE_AVAILABLE_EVENT = "update-available";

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

/** Downloads, installs and restarts. May never return. */
export const installUpdate = () => desktopInvoke<null>("update_install");

export function onUpdateAvailable(handler: (version: string) => void): () => void {
  return desktopListen<{ version?: unknown }>(UPDATE_AVAILABLE_EVENT, (payload) => {
    const version = text(payload?.version);
    if (version) handler(version);
  });
}
