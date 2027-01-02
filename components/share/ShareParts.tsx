"use client";

import type { ReactNode } from "react";
import { Check, ChevronDown, Copy, MoreHorizontal, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** The pieces every Share dialog is built from, so their rows look and work alike. */

export type ShareRole = "viewer" | "editor";
/** What each role means for the thing being shared, in a few words. */
export type RoleDetails = Record<ShareRole, string>;

const LABELS: Record<ShareRole, string> = { editor: "Can edit", viewer: "Can view" };

export const roleLabel = (role: ShareRole) => LABELS[role];

/** A menu item's words: what it is, and under it what that means. */
export function ChoiceText({ label, detail }: { label: string; detail?: string }) {
  return (
    <span>
      <span className="block">{label}</span>
      {detail ? <span className="block text-xs text-muted-foreground">{detail}</span> : null}
    </span>
  );
}

/** The two roles as menu choices. Goes inside a menu. */
export function RoleChoices({
  role,
  roles,
  onChange,
}: {
  role: ShareRole;
  roles: RoleDetails;
  onChange: (role: ShareRole) => void;
}) {
  return (
    <DropdownMenuRadioGroup
      value={role}
      onValueChange={(next: ShareRole) => {
        if (next !== role) onChange(next);
      }}
    >
      {(["editor", "viewer"] as const).map((option) => (
        <DropdownMenuRadioItem key={option} value={option} closeOnClick className="py-1.5">
          <ChoiceText label={LABELS[option]} detail={roles[option]} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** A role as quiet text that opens its choices; with `onRemove`, also "Remove". */
export function RoleMenu({
  label,
  role,
  roles,
  disabled,
  onChange,
  onRemove,
}: {
  /** The button's accessible name, before the role. */
  label: string;
  role: ShareRole;
  roles: RoleDetails;
  disabled?: boolean;
  onChange: (role: ShareRole) => void;
  onRemove?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={disabled}
            aria-label={`${label}: ${LABELS[role]}`}
          />
        }
      >
        {LABELS[role]}
        <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <RoleChoices role={role} roles={roles} onChange={onChange} />
        {onRemove ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className="py-1.5" onClick={onRemove}>
              Remove
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One kind of link: what it does in a line, then "Create", or "Copy" and a
 * menu of its settings once it exists.
 */
export function ShareLinkRow({
  icon: Icon,
  name,
  detail,
  warning = false,
  on,
  disabled,
  copied,
  onCreate,
  onCopy,
  copyDisabled = false,
  menu,
}: {
  icon: LucideIcon;
  name: string;
  detail: string;
  /** Show `detail` as something to fix. */
  warning?: boolean;
  on: boolean;
  disabled: boolean;
  copied: boolean;
  onCreate: () => void;
  onCopy: () => void;
  copyDisabled?: boolean;
  /** The settings, as menu items. */
  menu: ReactNode;
}) {
  return (
    <div role="group" aria-label={name} className="flex items-center gap-3">
      <span
        aria-hidden
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full",
          on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{name}</p>
        <p className={cn("text-xs", warning ? "text-destructive" : "text-muted-foreground")}>{detail}</p>
      </div>
      {on ? (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || copyDisabled}
            onClick={onCopy}
            aria-label={`Copy ${name.toLowerCase()}`}
          >
            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  disabled={disabled}
                  aria-label={`${name} settings`}
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={disabled}
          onClick={onCreate}
          aria-label={`Create ${name.toLowerCase()}`}
        >
          Create
        </Button>
      )}
    </div>
  );
}

/** The end of every link's menu. */
export function LinkMenuEnd({ onReplace, onTurnOff }: { onReplace?: () => void; onTurnOff: () => void }) {
  return (
    <>
      <DropdownMenuSeparator />
      {onReplace ? (
        <DropdownMenuItem className="py-1.5" onClick={onReplace}>
          <ChoiceText label="Replace link" detail="The current one stops working." />
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem variant="destructive" className="py-1.5" onClick={onTurnOff}>
        Turn off
      </DropdownMenuItem>
    </>
  );
}
