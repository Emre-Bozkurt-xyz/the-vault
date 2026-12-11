"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import type { ExtensionRenderContext } from "@/lib/extension-api";
import { registerDock, type DockHandle, type DockPlacement } from "@/lib/extension-host/dock";
import { cn } from "@/lib/utils";

export type ExtensionDockProps = {
  ctx: Pick<ExtensionRenderContext, "surface">;
  /** The block's root element: the dock shows while enough of it is on screen. */
  anchorRef: RefObject<HTMLElement | null>;
  /** The dock's accessible name (it is a landmark region). */
  label: string;
  /** Classes for the wrapper around `children`, for the extension's own styles. */
  className?: string;
  children: ReactNode;
};

/**
 * One bar fixed to the bottom of the screen while its block is on screen
 * (`docs/33_KITCHEN_POLISH_PLAN.md` §7 item 4): above the phone navigation
 * and the on-screen keyboard, as wide as the block. Only one dock shows at a
 * time, the one whose block is nearest the middle of the screen; one being
 * typed in keeps it. Place it last in the block. The workspace pane gets
 * that much scroll room at its end, so the block's last rows can scroll clear
 * of it.
 *
 * Rendered in a portal on `document.body`, outside the Live editor, so typing
 * in it never reaches the document. On surfaces outside the workspace (public
 * and share pages, embeds) there is no room for it: the children render
 * inline, at the end of the block.
 */
export function ExtensionDock({ ctx, anchorRef, label, className, children }: ExtensionDockProps) {
  const inline = ctx.surface !== "workspace";
  const [placement, setPlacement] = useState<DockPlacement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<DockHandle | null>(null);

  useEffect(() => {
    if (inline) return;
    const handle = registerDock({
      anchor: () => anchorRef.current,
      frame: () => frameRef.current,
      onPlace: setPlacement,
    });
    handleRef.current = handle;
    return () => {
      handle.unregister();
      handleRef.current = null;
    };
  }, [inline, anchorRef]);

  // The anchor can be replaced without this component remounting.
  useEffect(() => {
    if (anchorRef.current) handleRef.current?.observe(anchorRef.current);
  });

  const shown = placement !== null;
  useEffect(() => {
    const frame = frameRef.current;
    if (!shown || !frame) return;
    if (typeof ResizeObserver === "undefined") return;
    // Fires once on observe, then on every change of size.
    const observer = new ResizeObserver(() => handleRef.current?.reportHeight(frame.offsetHeight));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [shown]);

  if (inline) {
    return <div className={cn("vault-dock-inline", className)}>{children}</div>;
  }

  if (!placement || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={frameRef}
      role="region"
      aria-label={label}
      data-extension-dock=""
      className="vault-dock"
      style={{
        left: placement.left,
        width: placement.width,
        bottom: `max(${placement.bottom}px, env(safe-area-inset-bottom))`,
      }}
    >
      <div className={className}>{children}</div>
    </div>,
    document.body,
  );
}
