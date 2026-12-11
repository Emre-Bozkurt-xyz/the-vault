"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import {
  subscribeToWorkspaceToasts,
  type WorkspaceToastDetail,
} from "@/lib/workspace-toast";
import { cn } from "@/lib/utils";
import { subscribeViewportInsets } from "@/lib/viewport-insets";

/**
 * Renders `showWorkspaceToast` messages at the bottom of the page. Mounted by
 * the root layout (not the workspace shell) so share and public pages can toast
 * too: the desktop app's download notices land there.
 */
export function WorkspaceToast() {
  const [toast, setToast] = useState<(WorkspaceToastDetail & { id: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const counterRef = useRef(0);

  useEffect(
    () =>
      subscribeToWorkspaceToasts((detail) => {
        counterRef.current += 1;
        setBusy(false);
        setToast({ ...detail, id: counterRef.current });
      }),
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.durationMs ?? 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // While shown, keep `--vault-keyboard-inset` current: the toast's `bottom`
  // (components.css) clears the keyboard, the phone navigation and any dock.
  const shown = toast !== null;
  useEffect(() => (shown ? subscribeViewportInsets(() => {}) : undefined), [shown]);

  if (!toast) return null;

  return (
    <div
      role="status"
      data-workspace-toast
      aria-live="polite"
      className={cn(
        "vault-toast fixed left-1/2 z-[90] flex w-max max-w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 rounded-lg border border-border/80 bg-popover py-1 pl-3.5 pr-1 text-sm text-popover-foreground shadow-lg",
        toast.tone === "error" && "border-destructive/60",
      )}
    >
      <span className={cn("min-w-0 flex-1", toast.tone === "error" && "text-destructive")}>
        {toast.message}
      </span>
      {toast.action ? (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const current = toast.id;
            await toast.action?.run();
            setToast((shown) => (shown?.id === current ? null : shown));
          }}
          // A thumb-sized target: Undo is what a phone reaches for.
          className="min-h-9 shrink-0 rounded-md px-2.5 text-sm font-medium text-primary transition hover:bg-muted disabled:opacity-50"
        >
          {toast.action.label}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setToast(null)}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
