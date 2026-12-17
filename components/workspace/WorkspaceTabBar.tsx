"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileText, Globe2, Home, ImageIcon, LayoutGrid, ListChecks, Paintbrush, Settings, ShieldCheck, X, Plus } from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { cn } from "@/lib/utils";
import { WindowControls } from "@/components/desktop/WindowControls";
import { useGlobalShortcuts } from "@/components/shortcuts/KeybindingsProvider";
import {
  recordClosedTab,
  takeReopenableTab,
} from "@/components/workspace/closed-tabs";
import {
  forgetRecentTabs,
  recentOpenTabs,
  touchRecentTab,
} from "@/components/workspace/recent-tabs";
import {
  TabSwitcherOverlay,
  useTabSwitcher,
  type TabSwitcherItem,
} from "@/components/workspace/TabSwitcher";
import {
  subscribeToWorkspaceCloseActiveTab,
  subscribeToWorkspaceTabCommand,
  subscribeToWorkspaceDocumentChanges,
  subscribeToWorkspaceDocumentRemovals,
  subscribeToWorkspaceTabOpened,
} from "@/components/workspace/workspace-events";
import {
  maxWorkspaceTabs as maxTabs,
  writeWorkspaceTabsCookie,
} from "@/lib/workspace-layout";
import type {
  WorkspacePageDescriptor,
  WorkspacePageType,
  WorkspaceTab,
} from "@/components/workspace/workspace-types";

const iconByType: Record<WorkspacePageType, typeof Home> = {
  new: Home,
  document: FileText,
  public: Globe2,
  guide: FileText,
  gallery: LayoutGrid,
  assets: ImageIcon,
  tasks: ListChecks,
  snippets: Paintbrush,
  settings: Settings,
  admin: ShieldCheck,
};

export function WorkspaceTabBar({
  activePage,
  initialTabs,
  folderPathByHref,
  iconByHref,
  titleByHref,
}: {
  activePage: WorkspacePageDescriptor;
  initialTabs?: WorkspaceTab[];
  /** Query-free document href -> its page icon (frontmatter `icon:`). */
  iconByHref?: Map<string, string>;
  /**
   * Query-free document href -> its current title, from the live tree
   * (docs/29_LIVE_UPDATES_PLAN.md). Display only, and only for background
   * tabs: a rename in another tab or by another user shows at once, while the
   * active tab keeps following its own page (whose editor may hold a newer,
   * still-unsaved title). The cookie keeps the stored title.
   */
  titleByHref?: Map<string, string>;
  /**
   * Query-free document href -> the display path of the folder holding it.
   * Derived live from the sidebar tree rather than stored on the tab, because
   * tabs are persisted in a cookie and a folder can be renamed or moved while
   * a tab sits open.
   */
  folderPathByHref?: Map<string, string>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentHref = useMemo(() => {
    const query = searchParams.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, searchParams]);
  const activeHref = activePage.href || currentHref;
  const canonicalActiveHref = canonicalWorkspaceTabHref(activeHref, activePage.type);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() =>
    mergeActiveTab(initialTabs ?? [], {
      ...activePage,
      href: canonicalActiveHref,
      id: canonicalActiveHref,
    }),
  );
  // The tab the user just asked for (a click, Ctrl+Tab, closing the active
  // tab, reopening one). It shows as active on the next frame, while the page
  // itself is still on its way; the real active page arriving, or any other
  // navigation, ends it.
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [settledActiveHref, setSettledActiveHref] = useState(canonicalActiveHref);
  if (settledActiveHref !== canonicalActiveHref) {
    setSettledActiveHref(canonicalActiveHref);
    setPendingHref(null);
  }
  const shownActiveHref = pendingHref ?? canonicalActiveHref;
  // A navigation that never lands (offline, an error page) must not leave a
  // tab looking active for good.
  useEffect(() => {
    if (!pendingHref) return;
    const timeout = window.setTimeout(() => setPendingHref(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [pendingHref]);
  // The page that arrived is the most recently used tab (Ctrl+Tab's order).
  useEffect(() => {
    touchRecentTab(canonicalActiveHref);
  }, [canonicalActiveHref]);
  // Set when a drag begins so the click that fires right after the drop does
  // not navigate the tab's link. Reset on the next pointer down (a fresh
  // gesture), so a real tap is never swallowed.
  const justDraggedRef = useRef(false);
  // Mirrors `tabs` so the removal handler can read the freshest list and decide
  // the neighbor tab synchronously (no side effects inside a state updater).
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  // Mouse drags start after a small move; touch drags need a short press-and-
  // hold (so a quick horizontal swipe still scrolls the overflowing strip);
  // keyboard reordering works via the sortable coordinate getter.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setTabs((currentTabs) => {
        const activeTab = {
          ...activePage,
          href: canonicalActiveHref,
          id: canonicalActiveHref,
        };
        const nextTabs = mergeActiveTab(currentTabs, activeTab);

        writeWorkspaceTabsCookie(nextTabs);
        return nextTabs;
      });
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [activePage, canonicalActiveHref]);

  // Opens a tab in the background. Deliberately does not navigate: `/def`
  // creates a definition while the author is mid-sentence, and the point is that
  // they keep writing. Reads and writes `tabsRef` so a burst of these cannot
  // each start from the same stale list.
  useEffect(() => {
    return subscribeToWorkspaceTabOpened(({ href, title }) => {
      const currentTabs = tabsRef.current;

      if (currentTabs.some((tab) => tab.href === href)) {
        return;
      }

      const nextTabs = [
        ...currentTabs,
        { id: href, href, title, type: "document" as const },
      ].slice(-maxTabs);
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      writeWorkspaceTabsCookie(nextTabs);
    });
  }, []);

  // A rename from the Files panel retitles every open tab of that document,
  // not just the active one (which follows `activePage`).
  useEffect(() => {
    return subscribeToWorkspaceDocumentChanges(({ id, title, renamed }) => {
      const currentTabs = tabsRef.current;

      if (
        !renamed ||
        !title ||
        !currentTabs.some((tab) => isDocumentTabForId(tab, id) && tab.title !== title)
      ) {
        return;
      }

      const nextTabs = currentTabs.map((tab) =>
        isDocumentTabForId(tab, id) ? { ...tab, title } : tab,
      );
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      writeWorkspaceTabsCookie(nextTabs);
    });
  }, []);

  useEffect(() => {
    return subscribeToWorkspaceDocumentRemovals(({ id }) => {
      const currentTabs = tabsRef.current;
      const firstRemovedIndex = currentTabs.findIndex((tab) =>
        isDocumentTabForId(tab, id),
      );

      if (firstRemovedIndex < 0) {
        return;
      }

      const nextTabs = currentTabs.filter((tab) => !isDocumentTabForId(tab, id));
      forgetRecentTabs(
        currentTabs.filter((tab) => isDocumentTabForId(tab, id)).map((tab) => tab.href),
      );
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      writeWorkspaceTabsCookie(nextTabs);

      // Only redirect when the closed tab was the active one. Prefer the tab to
      // the left; fall back to the one that shifted into its place (the right
      // neighbor), then the first tab, then the empty new-tab view.
      if (isDocumentHrefForId(canonicalActiveHref, id)) {
        const nextActive =
          nextTabs[Math.max(0, firstRemovedIndex - 1)] ??
          nextTabs[firstRemovedIndex] ??
          nextTabs[0];

        router.push(nextActive?.href ?? "/workspace");
      }
    });
  }, [canonicalActiveHref, router]);

  function navigateToTab(href: string) {
    // Recorded now, not when the page arrives, so a second Ctrl+Tab pressed
    // before then already goes back.
    touchRecentTab(href);
    setPendingHref(href);
    router.push(href);
  }

  // A click on a tab navigates through its own link.
  function markTabClicked(href: string) {
    touchRecentTab(href);
    setPendingHref(href);
  }

  function closeTab(tab: WorkspaceTab) {
    // Decided from the freshest list, outside any state updater (React may run
    // updaters twice in development, which would navigate twice).
    const currentTabs = tabsRef.current;
    const index = currentTabs.findIndex((candidate) => candidate.href === tab.href);
    if (index < 0) {
      return;
    }
    // Remember it for "Reopen closed tab".
    recordClosedTab(tab, index);

    const nextTabs = currentTabs.filter((candidate) => candidate.href !== tab.href);
    forgetRecentTabs([tab.href]);
    tabsRef.current = nextTabs;
    setTabs(nextTabs);
    writeWorkspaceTabsCookie(nextTabs);

    // Closing the tab that looks active moves to its neighbour at once: the
    // neighbour is marked active on the next frame, before its page arrives.
    if (tab.href === shownActiveHref) {
      const nextActive = nextTabs[Math.max(0, index - 1)] ?? nextTabs[0];
      navigateToTab(nextActive?.href ?? "/workspace");
    }
  }

  function closeActiveTab() {
    const activeTab = tabsRef.current.find((tab) => tab.href === shownActiveHref);
    if (activeTab) {
      closeTab(activeTab);
    }
  }

  // Same destination as the strip's "+" button.
  function openNewTab() {
    router.push("/workspace");
  }

  // Ctrl+Tab / Ctrl+Shift+Tab on the desktop: most recently used order, with
  // the switcher while the modifier is held (TabSwitcher.tsx).
  const switcher = useTabSwitcher((href) => {
    if (href !== shownActiveHref) navigateToTab(href);
  });
  function startTabSwitch(direction: 1 | -1) {
    const hrefs = recentOpenTabs(
      tabsRef.current.map((tab) => tab.href),
      shownActiveHref,
    );
    switcher.start(hrefs, direction);
  }
  const switcherItems = useMemo<TabSwitcherItem[]>(() => {
    if (!switcher.view?.visible) return [];
    const byHref = new Map(tabs.map((tab) => [tab.href, tab]));
    // One item per href, in order, so indexes match the switcher's even if a
    // tab closed (another device removed its document) while it was open.
    return switcher.view.hrefs.map((href) => {
      const tab = byHref.get(href);
      const baseHref = href.split("?")[0] ?? href;
      return {
        href,
        title:
          (href === shownActiveHref ? undefined : titleByHref?.get(baseHref)) ??
          tab?.title ??
          baseHref,
        folderPath: folderPathByHref?.get(baseHref),
        icon: <TabIcon type={tab?.type ?? "document"} pageIcon={iconByHref?.get(baseHref)} />,
      };
    });
  }, [switcher.view, tabs, shownActiveHref, titleByHref, folderPathByHref, iconByHref]);

  // Next / previous tab in strip order (Ctrl+PageDown / Ctrl+PageUp on the
  // desktop), wrapping around. With no active tab in the list (a page that is
  // not a tab), next goes to the first and previous the last.
  function cycleTab(direction: 1 | -1) {
    const list = tabsRef.current;
    if (list.length === 0) {
      return;
    }
    const index = list.findIndex((tab) => tab.href === shownActiveHref);
    const target =
      index < 0
        ? direction === 1
          ? 0
          : list.length - 1
        : (index + direction + list.length) % list.length;
    const next = list[target];
    if (next && next.href !== shownActiveHref) {
      navigateToTab(next.href);
    }
  }

  // Restores the most recently closed tab that is not open, at its old place.
  function reopenClosedTab() {
    const currentTabs = tabsRef.current;
    const entry = takeReopenableTab(new Set(currentTabs.map((tab) => tab.href)));
    if (!entry) {
      return;
    }

    const nextTabs = [...currentTabs];
    nextTabs.splice(Math.min(entry.index, nextTabs.length), 0, entry.tab);
    const trimmed = nextTabs.slice(-maxTabs);
    tabsRef.current = trimmed;
    setTabs(trimmed);
    writeWorkspaceTabsCookie(trimmed);
    navigateToTab(entry.tab.href);
  }

  // Alt+W by default on the web (Ctrl/Cmd+W belongs to the browser); the other
  // tab chords have no web default and the desktop app binds them. The
  // palette's tab commands reach the same paths through window events.
  useGlobalShortcuts({
    "global.closeTab": closeActiveTab,
    "global.newTab": openNewTab,
    "global.switchRecentTab": () => startTabSwitch(1),
    "global.switchRecentTabBack": () => startTabSwitch(-1),
    "global.nextTab": () => cycleTab(1),
    "global.prevTab": () => cycleTab(-1),
    "global.reopenClosedTab": reopenClosedTab,
  });
  const closeActiveTabRef = useRef(closeActiveTab);
  const tabCommandsRef = useRef({ openNewTab, reopenClosedTab });
  useEffect(() => {
    closeActiveTabRef.current = closeActiveTab;
    tabCommandsRef.current = { openNewTab, reopenClosedTab };
  });
  useEffect(() => {
    return subscribeToWorkspaceCloseActiveTab(() => closeActiveTabRef.current());
  }, []);
  useEffect(() => {
    return subscribeToWorkspaceTabCommand((command) => {
      if (command === "new") tabCommandsRef.current.openNewTab();
      else tabCommandsRef.current.reopenClosedTab();
    });
  }, []);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    setTabs((currentTabs) => {
      const fromIndex = currentTabs.findIndex((tab) => tab.href === active.id);
      const toIndex = currentTabs.findIndex((tab) => tab.href === over.id);

      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
        return currentTabs;
      }

      const nextTabs = arrayMove(currentTabs, fromIndex, toIndex);
      writeWorkspaceTabsCookie(nextTabs);
      return nextTabs;
    });
  }

  return (
    <div
      data-tab-strip
      // On desktop the strip is the window's title bar (app/styles/desktop.css):
      // its empty background drags the window and double-click maximizes.
      // Tabs and buttons never carry the attribute, so they stay clickable.
      data-tauri-drag-region=""
      className="flex h-11 shrink-0 min-w-0 items-center overflow-x-auto border-b border-border/50 bg-sidebar"
    >
      <DndContext
        // Without an explicit id, dnd-kit derives `aria-describedby` from a
        // module-level counter (`useUniqueId`, not React's `useId`). That
        // counter keeps climbing across renders in the server process while it
        // restarts at 0 in the browser, so every SortableTab hydrated with a
        // mismatched attribute and React logged it on every page load. Any
        // stable string fixes it: `useUniqueId` returns the value it is given.
        id="workspace-tab-bar"
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis]}
        onDragStart={() => {
          justDraggedRef.current = true;
        }}
        onDragEnd={handleDragEnd}
      >
        <div
          data-tab-scroll
          data-tauri-drag-region=""
          className="vault-tab-scroll flex min-w-max items-center gap-1 px-1.5"
        >
          <SortableContext
            items={tabs.map((tab) => tab.href)}
            strategy={horizontalListSortingStrategy}
          >
            {tabs.map((tab) => {
              const baseHref = tab.href.split("?")[0] ?? tab.href;
              const isActive = tab.href === shownActiveHref;
              const liveTitle = isActive ? undefined : titleByHref?.get(baseHref);

              return (
                <SortableTab
                  key={tab.href}
                  tab={liveTitle && liveTitle !== tab.title ? { ...tab, title: liveTitle } : tab}
                  isActive={isActive}
                  folderPath={folderPathByHref?.get(baseHref)}
                  pageIcon={iconByHref?.get(baseHref)}
                  justDraggedRef={justDraggedRef}
                  onClose={closeTab}
                  onNavigate={markTabClicked}
                />
              );
            })}
          </SortableContext>
        </div>
        <Link
          href="/workspace"
          aria-label="Open new tab"
          className="mr-1 flex size-8 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <Plus className="size-4" />
        </Link>
      </DndContext>
      <div data-tab-drag className="vault-tab-drag" data-tauri-drag-region="" />
      <WindowControls />
      <TabSwitcherOverlay
        view={switcher.view}
        items={switcherItems}
        onHighlight={switcher.highlight}
        onPick={switcher.pick}
      />
    </div>
  );
}

function SortableTab({
  tab,
  isActive,
  folderPath,
  pageIcon,
  justDraggedRef,
  onClose,
  onNavigate,
}: {
  tab: WorkspaceTab;
  isActive: boolean;
  folderPath?: string;
  pageIcon?: string;
  justDraggedRef: RefObject<boolean>;
  onClose: (tab: WorkspaceTab) => void;
  /** A plain click is about to navigate to this tab. */
  onNavigate: (href: string) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tab.href });

  // The active tab is always on screen in the strip, however it was opened
  // (Ctrl+K, a link, Back): scroll the strip, never the page, just enough to
  // show it whole. Instantly when the bar first renders, smoothly after.
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const revealedOnceRef = useRef(false);
  useEffect(() => {
    const node = nodeRef.current;
    if (!isActive || !node) return;
    // The scroll container is the tab list on desktop and the whole strip in a
    // browser.
    const scroller = node.closest<HTMLElement>("[data-tab-scroll]");
    const strip =
      scroller && getComputedStyle(scroller).overflowX !== "visible"
        ? scroller
        : node.closest<HTMLElement>("[data-tab-strip]");
    if (!strip) return;
    const gutter = 24;
    const tabLeft = node.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    const tabRight = tabLeft + node.offsetWidth;
    const viewLeft = strip.scrollLeft;
    const viewRight = viewLeft + strip.clientWidth;
    let target: number | null = null;
    if (tabLeft - gutter < viewLeft) target = tabLeft - gutter;
    else if (tabRight + gutter > viewRight) target = tabRight + gutter - strip.clientWidth;
    if (target !== null) {
      strip.scrollTo({ left: Math.max(0, target), behavior: revealedOnceRef.current ? "smooth" : "auto" });
    }
    revealedOnceRef.current = true;
  }, [isActive, tab.href]);

  return (
    <div
      ref={(element) => {
        setNodeRef(element);
        nodeRef.current = element;
      }}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      // `touch-pan-x` keeps the strip horizontally scrollable on touch; the
      // TouchSensor's press-and-hold delay is what distinguishes a scroll from
      // a reorder. `select-none` + no-callout stop text selection / the mobile
      // link menu that a long-press on the inner <a> would otherwise trigger.
      className={cn(
        "group relative flex h-9 min-w-32 max-w-56 flex-none touch-pan-x cursor-grab select-none items-center gap-2 rounded-md px-2.5 text-[0.8125rem] [-webkit-touch-callout:none] active:cursor-grabbing sm:h-8 sm:min-w-36",
        isActive
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground [&_a>svg]:text-vault-caret"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
        isDragging ? "z-10 opacity-95 shadow-lg shadow-black/30" : null,
      )}
      onPointerDownCapture={() => {
        // Fresh gesture: any prior drag-end click guard no longer applies.
        justDraggedRef.current = false;
      }}
      onContextMenu={(event) => event.preventDefault()}
      onAuxClick={(event) => {
        if (event.button === 1) {
          event.preventDefault();
          onClose(tab);
        }
      }}
      {...attributes}
      {...listeners}
    >
      <Link
        href={tab.href}
        aria-current={isActive ? "page" : undefined}
        draggable={false}
        // Two tabs can carry the same title from different folders, so the
        // hover hint is the full path when there is one.
        title={folderPath ? `${folderPath}/${tab.title}` : tab.title}
        onClick={(event) => {
          // Swallow the click synthesized right after a drag so it does not
          // navigate to the tab we just dropped.
          if (justDraggedRef.current) {
            event.preventDefault();
            return;
          }
          // Only a plain click stays in this tab (a modified one opens a new
          // browser tab or window).
          if (
            !isActive &&
            event.button === 0 &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey
          ) {
            onNavigate(tab.href);
          }
        }}
        onAuxClick={(event) => {
          if (event.button === 1) {
            event.preventDefault();
          }
        }}
        className="flex min-w-0 flex-1 items-center gap-2"
      >
        <TabIcon type={tab.type} pageIcon={pageIcon} />
        <span className="truncate">{tab.title}</span>
      </Link>
      <button
        type="button"
        data-tab-close
        aria-label={`Close ${tab.title}`}
        // Keep a press on the close button from starting a drag: stop the
        // sensor activator events (mouse/touch) from reaching the tab's
        // drag listeners on the parent.
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onClick={() => onClose(tab)}
        className={cn(
          "rounded-sm p-1 text-muted-foreground transition hover:bg-foreground/10 hover:text-foreground",
          isActive ? "opacity-100" : "pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
        )}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** A tab's page icon (frontmatter `icon:`) or the icon of its kind of page. */
function TabIcon({ type, pageIcon }: { type: WorkspacePageType; pageIcon?: string }): ReactNode {
  if (pageIcon) {
    return (
      <span aria-hidden="true" className="w-3.5 shrink-0 text-center text-[0.8rem] leading-none">
        {pageIcon}
      </span>
    );
  }
  const Icon = iconByType[type] ?? FileText;
  return <Icon className="size-3.5 shrink-0" />;
}

function mergeActiveTab(tabs: WorkspaceTab[], activeTab: WorkspaceTab) {
  const normalizedActiveTab = normalizeWorkspaceTab(activeTab);
  const normalizedTabs = dedupeWorkspaceTabs(tabs.map(normalizeWorkspaceTab));
  const existingIndex = normalizedTabs.findIndex(
    (tab) => tab.href === normalizedActiveTab.href,
  );

  return existingIndex >= 0
    ? normalizedTabs.map((tab, index) =>
        index === existingIndex ? normalizedActiveTab : tab,
      )
    : [...normalizedTabs, normalizedActiveTab].slice(-maxTabs);
}

function normalizeWorkspaceTab(tab: WorkspaceTab): WorkspaceTab {
  const href = canonicalWorkspaceTabHref(tab.href, tab.type);

  return {
    ...tab,
    href,
    id: href,
  };
}

function canonicalWorkspaceTabHref(href: string, type: WorkspacePageType) {
  const pathname = href.split("?")[0] ?? href;

  if (type === "gallery" && pathname === "/gallery") {
    return pathname;
  }

  if (type === "assets" && pathname === "/assets") {
    return pathname;
  }

  if (type === "tasks" && pathname === "/tasks") {
    return pathname;
  }

  // A section or account notice selects content within the same Settings tab.
  if (type === "settings" && pathname === "/dashboard/settings") {
    return pathname;
  }

  // One Snippets tab, whichever snippet it has open (`?snippet=`).
  if (type === "snippets" && pathname === "/snippets") {
    return pathname;
  }

  return href;
}

function dedupeWorkspaceTabs(tabs: WorkspaceTab[]) {
  const seen = new Set<string>();
  const next: WorkspaceTab[] = [];

  for (const tab of tabs) {
    if (seen.has(tab.href)) {
      continue;
    }

    seen.add(tab.href);
    next.push(tab);
  }

  return next;
}

function isDocumentTabForId(tab: WorkspaceTab, documentId: string) {
  return tab.type === "document" && isDocumentHrefForId(tab.href, documentId);
}

function isDocumentHrefForId(href: string, documentId: string) {
  return (href.split("?")[0] ?? href) === `/docs/${documentId}`;
}
