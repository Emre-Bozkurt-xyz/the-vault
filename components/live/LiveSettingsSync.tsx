"use client";

import { useEffect, useRef } from "react";

import { useLiveRouterRefresh } from "@/components/live/use-live-router-refresh";
import { useVaultTheme, type Theme } from "@/components/theme-provider";
import { noteConfirmMoveToBinChanged } from "@/components/workspace/move-to-bin-preference";

/**
 * Keeps this tab in step with settings changed in another tab or device (the
 * `settings` live topic, docs/29_LIVE_UPDATES_PLAN.md §2.3). Mounted once in
 * the workspace layout, inside `LiveProvider`.
 *
 * A notice refreshes the route, which re-renders the layout with the stored
 * settings: keybindings (`KeybindingsProvider`), enabled extensions and their
 * settings (`ExtensionHostProvider`), the workspace chrome, the page (editor
 * preferences, attached snippet CSS) and an open settings modal all follow
 * their new props. Two things only apply on their own and are handled here:
 *
 * - the theme, set at first paint by the layout's pre-hydration script, which
 *   a refresh does not run again;
 * - "ask before Move to Bin", which a tab keeps as a local override once it
 *   changed it there (`move-to-bin-preference.ts`).
 *
 * The tab that made the change hears the same notice. That echo is a no-op:
 * the values it brings back are the ones this tab already shows. A tab whose
 * theme differs from the last stored one picked it itself and its own save is
 * in flight, so a stored value arriving in between is not applied over it.
 */
export function LiveSettingsSync({
  themeId,
  confirmMoveToBin,
}: {
  themeId: Theme;
  confirmMoveToBin: boolean;
}) {
  useLiveRouterRefresh(["settings"]);
  const { setTheme } = useVaultTheme();

  const storedThemeRef = useRef(themeId);
  useEffect(() => {
    const previous = storedThemeRef.current;
    if (previous === themeId) return;
    storedThemeRef.current = themeId;
    if (document.documentElement.dataset.theme !== previous) return;
    setTheme(themeId);
  }, [themeId, setTheme]);

  const storedConfirmRef = useRef(confirmMoveToBin);
  useEffect(() => {
    if (storedConfirmRef.current === confirmMoveToBin) return;
    storedConfirmRef.current = confirmMoveToBin;
    noteConfirmMoveToBinChanged(confirmMoveToBin);
  }, [confirmMoveToBin]);

  return null;
}
