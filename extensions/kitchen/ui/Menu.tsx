"use client";

import { MoreHorizontal } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type MenuItem = {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  /** Shown in red: Delete. */
  danger?: boolean;
  disabled?: boolean;
  /** Draws a line above this item. */
  separated?: boolean;
};

/**
 * The "⋯" overflow: actions that do not earn a place on the row or in the
 * footer (Tossed, Move to …, Delete). `label` names the button ("More for
 * Eggs").
 */
export function Menu({ label, items, className }: { label: string; items: ReadonlyArray<MenuItem>; className?: string }) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={label} title={label} className={cn("vault-kitchen-icon-button", className)}>
        <MoreHorizontal aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="vault-kitchen-menu min-w-44">
        {items.map((item, index) => (
          <Fragment key={`${item.label}:${index}`}>
            {item.separated && index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              variant={item.danger ? "destructive" : "default"}
              disabled={item.disabled}
              onClick={item.onSelect}
              className="min-h-11 px-3 text-[0.9375rem]"
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
