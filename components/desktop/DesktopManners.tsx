"use client";

import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/detect";

// Places where the browser's own context menu is useful: editable text, the
// editor, and links/images inside document content (copy link, copy image).
const EDITABLE =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor';
const CONTENT_LINK_OR_IMAGE =
  ':is(.vault-markdown, .vault-document-canvas, article) :is(a[href], img)';

/**
 * Desktop apps do not show "Back / Reload / Inspect" menus. Suppresses the
 * browser's context menu in the desktop shell except over editable fields, the
 * editor, selected text and links/images in document content. Vault's own
 * context menus are React handlers on the same event and keep working. Renders
 * nothing and does nothing outside the desktop app.
 */
export function DesktopManners() {
  useEffect(() => {
    if (!isDesktop()) return;

    function onContextMenu(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(EDITABLE)) return;
      if (target?.closest(CONTENT_LINK_OR_IMAGE)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) return;
      event.preventDefault();
    }

    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  return null;
}
