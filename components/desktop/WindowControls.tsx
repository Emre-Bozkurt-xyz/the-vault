"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import {
  SNAP_LAYOUTS_DELAY_MS,
  closeWindow,
  getServerWindowState,
  getWindowState,
  minimizeWindow,
  showSnapLayouts,
  snapLayoutsOnHoverEnabled,
  subscribeWindowState,
  toggleMaximizeWindow,
} from "@/lib/desktop/window";

/**
 * Minimize / maximize / close for the frameless desktop window, styled like the
 * Windows 11 caption buttons (styles: app/styles/desktop.css). Always in the
 * DOM so server and client markup match; CSS shows it only under
 * `html[data-desktop]`, so a normal browser never sees it.
 *
 * No `data-tauri-drag-region` on anything here: the buttons must stay
 * clickable. They are out of the tab order like the native ones.
 */
export function WindowControls() {
  const state = useSyncExternalStore(
    subscribeWindowState,
    getWindowState,
    getServerWindowState,
  );
  const snapTimer = useRef<number | null>(null);

  function cancelSnap() {
    if (snapTimer.current !== null) {
      window.clearTimeout(snapTimer.current);
      snapTimer.current = null;
    }
  }

  // Windows 11 shows its snap-layout flyout when the pointer rests on the
  // maximize button; a custom button has to ask the shell for it. Opt-in: the
  // flyout it produces does not behave like the native one (see window.ts).
  function armSnap() {
    cancelSnap();
    if (!snapLayoutsOnHoverEnabled()) return;
    snapTimer.current = window.setTimeout(() => {
      snapTimer.current = null;
      void showSnapLayouts();
    }, SNAP_LAYOUTS_DELAY_MS);
  }

  useEffect(() => cancelSnap, []);

  const maximizeLabel = state.maximized ? "Restore" : "Maximize";

  return (
    <div
      className="vault-window-controls"
      data-window-controls
      data-focused={state.focused ? "true" : "false"}
      data-maximized={state.maximized ? "true" : "false"}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Minimize"
        title="Minimize"
        className="vault-caption-button"
        data-caption="minimize"
        onClick={() => void minimizeWindow()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" shapeRendering="crispEdges">
          <path d="M0 5.5H10" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={maximizeLabel}
        title={maximizeLabel}
        className="vault-caption-button"
        data-caption={state.maximized ? "restore" : "maximize"}
        onPointerEnter={armSnap}
        onPointerLeave={cancelSnap}
        onPointerDown={cancelSnap}
        onClick={() => {
          cancelSnap();
          void toggleMaximizeWindow();
        }}
      >
        {state.maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" shapeRendering="crispEdges">
            <path d="M2.5 2.5V.5H9.5V7.5H7.5" stroke="currentColor" strokeWidth="1" fill="none" />
            <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" shapeRendering="crispEdges">
            <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        )}
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close"
        title="Close"
        className="vault-caption-button vault-caption-close"
        data-caption="close"
        onClick={() => void closeWindow()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0L10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
    </div>
  );
}
