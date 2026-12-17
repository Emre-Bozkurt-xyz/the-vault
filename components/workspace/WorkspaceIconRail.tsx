"use client";

import {
  BookOpen,
  Files,
  ImageIcon,
  LayoutGrid,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";

import { VaultMark } from "@/components/vault-brand";
import { cn } from "@/lib/utils";
import type { WorkspacePanelMode } from "@/components/workspace/workspace-types";

type WorkspaceIconRailProps = {
  mode: WorkspacePanelMode;
  /** Whether the left panel is collapsed (the active icon shows unpressed). */
  collapsed: boolean;
  onToggle: () => void;
  onSettings: () => void;
  /** Mode buttons switch the left panel; panels hold the navigation. */
  onSelect: (mode: WorkspacePanelMode) => void;
  isAdmin?: boolean;
  /** The Tasks agenda is the `vault.tasks` extension's; hidden while it is off. */
  tasksEnabled?: boolean;
};

export function railItems(isAdmin: boolean, tasksEnabled: boolean) {
  return [
    { label: "Files", mode: "files" as const, icon: Files },
    { label: "Search", mode: "search" as const, icon: Search },
    ...(tasksEnabled
      ? [{ label: "Tasks", mode: "tasks" as const, icon: ListChecks }]
      : []),
    { label: "Gallery", mode: "gallery" as const, icon: LayoutGrid },
    { label: "Assets", mode: "assets" as const, icon: ImageIcon },
    { label: "Docs", mode: "docs" as const, icon: BookOpen },
    ...(isAdmin
      ? [{ label: "Admin", mode: "admin" as const, icon: ShieldCheck }]
      : []),
  ];
}

export function WorkspaceIconRail({
  mode,
  collapsed,
  onSelect,
  onToggle,
  onSettings,
  isAdmin = false,
  tasksEnabled = false,
}: WorkspaceIconRailProps) {
  const toggleLabel = collapsed ? "Show left panel" : "Hide left panel";
  const utilityClass =
    "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground";
  return (
    <nav
      aria-label="Side panels"
      // Desktop: the rail's empty space is part of the window's drag area.
      data-tauri-drag-region=""
      className="hidden w-12 shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-border/40 bg-sidebar pb-2 text-sidebar-foreground md:flex"
    >
      <div className="pointer-events-none grid h-11 shrink-0 place-items-center">
        <VaultMark className="w-5" />
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1">
        {railItems(isAdmin, tasksEnabled).map((item) => {
          const Icon = item.icon;
          const open = mode === item.mode && !collapsed;

          return (
            <button
              key={item.label}
              type="button"
              title={open ? `Hide ${item.label}` : item.label}
              aria-label={item.label}
              aria-pressed={open}
              onClick={() => onSelect(item.mode)}
              className={cn(
                "relative flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                open && "bg-sidebar-accent text-vault-caret",
                // The remembered mode stays marked while the panel is closed.
                mode === item.mode &&
                  collapsed &&
                  "after:absolute after:-left-2 after:top-1/2 after:h-3 after:w-0.5 after:-translate-y-1/2 after:rounded-full after:bg-muted-foreground/60",
              )}
            >
              <Icon className="size-4" />
            </button>
          );
        })}
      </div>
      <div className="mt-auto flex shrink-0 flex-col items-center gap-1">
        <button
          type="button"
          className={utilityClass}
          onClick={onSettings}
          aria-label="Settings"
          title="Settings"
        >
          <Settings className="size-4" />
        </button>
        <button
          type="button"
          className={utilityClass}
          onClick={onToggle}
          aria-label={toggleLabel}
          title={toggleLabel}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <PanelLeftClose className="size-4" />
          )}
        </button>
      </div>
    </nav>
  );
}
