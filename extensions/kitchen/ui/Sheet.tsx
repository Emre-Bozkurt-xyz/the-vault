"use client";

import { X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useViewportInsets } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import { IconButton } from "./controls";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Small text above the title ("Shopping for"). */
  eyebrow?: ReactNode;
  /** One line under the title; it is also the sheet's description. */
  subtitle?: ReactNode;
  subtitleClassName?: string;
  /** Pinned below the scrolling body: the sheet's one or two main actions. */
  footer?: ReactNode;
  /** `full` fills a phone's screen (the shopping list); a tall dialog elsewhere. */
  variant?: "default" | "full";
  /** Extra classes on the sheet (the dialog popup). */
  className?: string;
  titleClassName?: string;
  bodyClassName?: string;
  children?: ReactNode;
};

/** Phones: a bottom sheet over the keyboard, at most 85% of what is visible. */
const PHONE =
  "max-sm:top-auto max-sm:left-0 max-sm:bottom-[var(--sheet-keyboard,0px)] max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full max-sm:rounded-b-none max-sm:max-h-[calc(var(--sheet-visible,100dvh)*0.85)] sm:max-h-[min(90dvh,44rem)]";
/** Phones: the whole visible screen. Elsewhere a tall dialog. */
const FULL =
  "max-sm:top-[var(--sheet-top,0px)] max-sm:left-0 max-sm:bottom-auto max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full max-sm:h-[var(--sheet-visible,100dvh)] max-sm:max-h-none max-sm:rounded-none max-sm:border-0 sm:max-w-lg sm:h-[min(85dvh,46rem)] sm:max-h-[min(90dvh,46rem)]";

/**
 * Kitchen's sheet (docs/33_KITCHEN_POLISH_PLAN.md §4.2): a title row with a
 * close button, a scrolling body and a pinned footer for the main actions.
 * A bottom sheet on phones, no taller than 85% of the visible viewport (it
 * shrinks above the on-screen keyboard); a dialog on wide screens. Built on
 * the app's dialog, so focus stays inside and Escape or Back closes it.
 */
export function Sheet({
  open,
  onClose,
  title,
  eyebrow,
  subtitle,
  subtitleClassName,
  footer,
  variant = "default",
  className,
  titleClassName,
  bodyClassName,
  children,
}: SheetProps) {
  const insets = useViewportInsets();
  const style = {
    ...(insets.visibleHeight > 0 ? { "--sheet-visible": `${insets.visibleHeight}px` } : {}),
    "--sheet-keyboard": `${insets.keyboard}px`,
    "--sheet-top": `${insets.visibleTop}px`,
  } as CSSProperties;

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent
        showCloseButton={false}
        style={style}
        className={cn(
          "vault-kitchen-sheet flex flex-col gap-0 overflow-hidden p-0",
          variant === "full" ? FULL : PHONE,
          variant === "full" && "vault-kitchen-sheet--full",
          className,
        )}
      >
        <div className="vault-kitchen-sheet-head">
          <div className="vault-kitchen-sheet-heading">
            {eyebrow ? <p className="vault-kitchen-sheet-eyebrow">{eyebrow}</p> : null}
            <DialogTitle
              className={cn("vault-kitchen-sheet-title font-heading pr-0 text-[1.25rem] font-normal leading-tight tracking-normal", titleClassName)}
            >
              {title}
            </DialogTitle>
            {subtitle ? (
              <DialogDescription className={cn("vault-kitchen-sheet-subtitle text-[0.8125rem] leading-snug", subtitleClassName)}>
                {subtitle}
              </DialogDescription>
            ) : null}
          </div>
          <IconButton label="Close" onClick={onClose} className="vault-kitchen-sheet-close">
            <X aria-hidden="true" />
          </IconButton>
        </div>
        <div className={cn("vault-kitchen-sheet-body", bodyClassName)}>{children}</div>
        {footer ? <div className="vault-kitchen-sheet-foot">{footer}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
