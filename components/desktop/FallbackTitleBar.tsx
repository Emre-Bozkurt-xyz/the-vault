import { WindowControls } from "@/components/desktop/WindowControls";

/**
 * A slim title bar for pages that have no workspace tab strip (sign-in, share
 * and public pages, legal pages, onboarding, errors). Rendered from the root
 * layout on every page; app/styles/desktop.css shows it only under
 * `html[data-desktop]` when the page has no `[data-tab-strip]`, so the layout
 * stays static and a normal browser never sees it.
 */
export function FallbackTitleBar() {
  return (
    // "deep": the label inside the bar drags too. Buttons still block dragging
    // on their own (Tauri's drag script skips clickable elements).
    <div className="vault-fallback-titlebar" data-fallback-title-bar data-tauri-drag-region="deep">
      <span className="vault-fallback-titlebar-label" aria-hidden="true">
        Vault
      </span>
      <WindowControls />
    </div>
  );
}
