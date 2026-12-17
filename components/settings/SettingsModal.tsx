"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Blocks,
  ChevronDown,
  FileImage,
  Search,
  Keyboard,
  MonitorCog,
  MonitorSmartphone,
  Paintbrush,
  Plug,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Wrench,
} from "lucide-react";

import { useIsDesktop } from "@/components/desktop/use-desktop";
import { SettingsNavigationContext } from "@/components/settings/settings-navigation";
import type {
  SettingsIconKey,
  SettingsPage,
} from "@/components/settings/settings-pages";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { navigateFromOverlay } from "@/components/ui/use-close-on-back";
import { VaultMark } from "@/components/vault-brand";
import { cn } from "@/lib/utils";

const icons: Record<SettingsIconKey, typeof UserRound> = {
  account: UserRound,
  workspace: MonitorCog,
  editor: SlidersHorizontal,
  appearance: Paintbrush,
  snippets: Sparkles,
  "files-assets": FileImage,
  hotkeys: Keyboard,
  desktop: MonitorSmartphone,
  "connected-apps": Plug,
  "core-features": Settings2,
  extensions: Blocks,
  advanced: Wrench,
};

type SettingsModalProps = {
  pages: SettingsPage[];
  /**
   * The workspace modal loads its pages on open; until they arrive it shows a
   * placeholder (or a retry hint) instead of an empty dialog.
   */
  status?: "ready" | "loading" | "failed";
  /** The page shown first when the active page is not controlled. */
  defaultPageId?: string;
  /** Controlled active page; pair with `onActivePageChange`. */
  activePageId?: string;
  onActivePageChange?: (pageId: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  closeHref?: string;
};

export function SettingsModal({
  pages: allPages,
  status = "ready",
  defaultPageId,
  activePageId: controlledPageId,
  onActivePageChange,
  open: controlledOpen,
  onOpenChange,
  closeHref,
}: SettingsModalProps) {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const pages = useMemo(
    () =>
      isDesktop
        ? allPages
        : allPages.filter((candidate) => !candidate.desktopOnly),
    [allPages, isDesktop],
  );
  const [uncontrolledOpen, setUncontrolledOpen] = useState(true);
  const [uncontrolledPageId, setUncontrolledPageId] = useState(
    defaultPageId ?? pages[0]?.id ?? "",
  );
  const open = controlledOpen ?? uncontrolledOpen;
  const requestedPageId = controlledPageId ?? uncontrolledPageId;
  // Falls back to the first page when the requested one no longer exists — an
  // extension's page disappears the moment it is disabled from inside the modal.
  const page =
    pages.find((candidate) => candidate.id === requestedPageId) ?? pages[0];

  function goTo(pageId: string) {
    if (controlledPageId === undefined) {
      setUncontrolledPageId(pageId);
    }

    onActivePageChange?.(pageId);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(nextOpen);
    }

    onOpenChange?.(nextOpen);

    if (!nextOpen && closeHref) {
      // Avoid racing the dialog's history cleanup on a direct settings link.
      navigateFromOverlay(() => router.push(closeHref));
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden bg-background p-0 sm:max-w-none md:h-[min(88dvh,43rem)] md:w-[min(60rem,94vw)] md:grid-cols-[13.5rem_minmax(0,1fr)] md:grid-rows-1">
        <SectionNavigation pages={pages} activeId={page?.id} goTo={goTo} />

        <div
          key={page?.id}
          className="min-h-0 min-w-0 overflow-y-auto overscroll-contain"
        >
          {page ? (
            <div className="@container group/page relative px-5 pt-5 pb-8 md:px-8 md:pt-8 lg:px-10">
              <DialogHeader className="mb-5 gap-1 md:mb-6 md:pr-12">
                <DialogTitle className="font-heading pr-0 text-[2rem] group-has-[[data-settings-status]]/page:pr-16 leading-tight font-normal tracking-normal [overflow-wrap:anywhere] md:text-4xl">
                  {page.label}
                </DialogTitle>
                <DialogDescription className="text-[0.8125rem] leading-5 text-pretty">
                  {page.description}
                </DialogDescription>
              </DialogHeader>
              <SettingsNavigationContext.Provider value={goTo}>
                {page.content}
              </SettingsNavigationContext.Provider>
            </div>
          ) : (
            <div className="grid h-full place-items-center px-4 py-10 text-sm text-muted-foreground">
              <DialogHeader className="items-center text-center">
                <DialogTitle className="sr-only">Settings</DialogTitle>
                <DialogDescription>
                  {status === "failed"
                    ? "Settings could not be loaded. Close and reopen to try again."
                    : "Loading settings…"}
                </DialogDescription>
              </DialogHeader>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SectionNavigation({
  pages,
  activeId,
  goTo,
}: {
  pages: SettingsPage[];
  activeId?: string;
  goTo: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const nav = useRef<HTMLElement>(null);
  const term = query.trim().toLowerCase();
  const matches = pages.filter((page) =>
    page.label.toLowerCase().includes(term),
  );
  const extensions = pages.filter((page) => page.group === "extensions");

  // Deep links and the extension browser can open a page below the fold.
  useEffect(() => {
    if (!term) {
      nav.current
        ?.querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId, term]);

  function selectPage(id: string) {
    setQuery("");
    goTo(id);
  }

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-b border-border/60 bg-sidebar md:border-r md:border-b-0">
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-5 md:h-16">
        <VaultMark className="w-[1.125rem]" />
        <span className="hidden text-[0.9375rem] font-semibold md:block">
          Settings
        </span>
        <label className="relative flex h-full has-focus-visible:outline-2 items-center gap-2 font-medium md:hidden">
          Settings
          <ChevronDown className="size-4 text-muted-foreground" />
          <select
            aria-label="Settings section"
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            value={activeId ?? ""}
            onChange={(event) => selectPage(event.target.value)}
          >
            {pages
              .filter((item) => item.group === "core")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            {extensions.length > 0 && (
              <optgroup label="Extensions">
                {extensions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      </div>
      <label className="mx-3 mb-3 hidden h-8 shrink-0 items-center gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 text-muted-foreground focus-within:border-ring md:flex">
        <Search className="size-3.5 shrink-0" />
        <input
          type="search"
          aria-label="Find a section"
          placeholder="Find a section"
          className="min-w-0 flex-1 bg-transparent text-[0.8125rem] text-foreground outline-none placeholder:text-muted-foreground"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) selectPage(matches[0].id);
          }}
        />
      </label>
      <nav
        ref={nav}
        aria-label="Settings sections"
        className="hidden min-h-0 overflow-y-auto overscroll-contain px-3 pb-4 md:block"
      >
        {matches.map((item) => {
          const Icon = item.icon ? icons[item.icon] : null;
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => selectPage(item.id)}
              className={cn(
                "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[0.84375rem] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2",
                !Icon && "pl-9",
                item === extensions[0] && !term && "mt-3",
                active
                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                  : "text-foreground/70 hover:bg-sidebar-accent/60 hover:text-foreground",
              )}
            >
              {Icon && (
                <Icon
                  className={cn(
                    "size-4 shrink-0",
                    active ? "text-vault-caret" : "text-muted-foreground",
                  )}
                />
              )}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
        {term && !matches.length && (
          <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
            No matching sections.
          </p>
        )}
      </nav>
    </aside>
  );
}
