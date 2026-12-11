"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Files,
  GripVertical,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Settings,
  X,
} from "lucide-react";

import { openWorkspaceSettings } from "@/components/settings/SettingsModalController";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  subscribeToCloseRightPanel,
  subscribeToOpenRightPanel,
} from "@/lib/document-command-events";
import { cn } from "@/lib/utils";
import { observeBottomChrome } from "@/lib/viewport-insets";
import {
  PanelVisibilityProvider,
  useHydrated,
  useMediaQuery,
} from "@/components/workspace/panel-visibility";
import { WorkspaceIconRail, railItems } from "@/components/workspace/WorkspaceIconRail";
import {
  WorkspaceCommandPalette,
  openWorkspaceCommandPalette,
} from "@/components/workspace/WorkspaceCommandPalette";
import { WorkspaceTabBar } from "@/components/workspace/WorkspaceTabBar";
import { useScrollMemory } from "@/components/workspace/use-scroll-memory";
import { CaptureSavedRefresh } from "@/components/desktop/CaptureSavedRefresh";
import { MoveTasksDialogHost } from "@/components/tasks/MoveTasksDialog";
import { QuickAddTaskDialogHost } from "@/components/tasks/QuickAddTaskDialog";
import {
  clampWidth,
  leftPanelWidthBounds,
  rightPanelWidthBounds,
  writeWorkspaceLayoutCookie,
} from "@/lib/workspace-layout";
import type {
  WorkspaceLayoutState,
  WorkspacePageDescriptor,
  WorkspacePanelMode,
  WorkspaceTab,
} from "@/components/workspace/workspace-types";

type VaultWorkspaceShellProps = {
  activePage: WorkspacePageDescriptor;
  isAdmin?: boolean;
  filePanel: ReactNode;
  docsPanel?: ReactNode;
  searchPanel?: ReactNode;
  galleryPanel?: ReactNode;
  assetsPanel?: ReactNode;
  tasksPanel?: ReactNode;
  /** Whether the `vault.tasks` extension is on; gates its panel mode. */
  tasksEnabled?: boolean;
  adminPanel?: ReactNode;
  defaultPanelMode?: WorkspacePanelMode;
  initialLayout?: Partial<WorkspaceLayoutState>;
  initialTabs?: WorkspaceTab[];
  folderPathByHref?: Map<string, string>;
  /** Document href -> its page icon, for the tab strip. */
  iconByHref?: Map<string, string>;
  /** Document href -> its live title, for background tabs in the strip. */
  titleByHref?: Map<string, string>;
  contentClassName?: string;
  children: ReactNode;
  rightPanel?: ReactNode;
  rightPanelTitle?: string;
  /** A page-owned panel: always expanded while registered; hiding calls this. */
  onRightPanelClose?: () => void;
};

export function VaultWorkspaceShell({
  activePage,
  isAdmin = false,
  filePanel,
  docsPanel,
  searchPanel,
  galleryPanel,
  assetsPanel,
  tasksPanel,
  tasksEnabled = false,
  adminPanel,
  defaultPanelMode = "files",
  initialLayout,
  initialTabs,
  folderPathByHref,
  iconByHref,
  titleByHref,
  contentClassName,
  children,
  rightPanel,
  rightPanelTitle = "Context",
  onRightPanelClose,
}: VaultWorkspaceShellProps) {
  // Coming back to a tab returns to where it was scrolled.
  const mainRef = useRef<HTMLElement | null>(null);
  const mobileNavRef = useRef<HTMLElement | null>(null);
  // Things fixed to the bottom of the screen (the toast, an extension's dock)
  // sit above the phone navigation: publish its height.
  useEffect(() => (mobileNavRef.current ? observeBottomChrome(mobileNavRef.current) : undefined), []);
  useScrollMemory(mainRef, activePage.href || "/workspace");
  const [panelMode, setPanelMode] = useState<WorkspacePanelMode>(
    initialLayout?.panelMode ?? defaultPanelMode,
  );
  const [leftCollapsed, setLeftCollapsed] = useState(
    initialLayout?.leftCollapsed ?? false,
  );
  const [leftPanelWidth, setLeftPanelWidth] = useState(
    initialLayout?.leftWidth ?? leftPanelWidthBounds.default,
  );
  const [rightCollapsed, setRightCollapsed] = useState(
    initialLayout?.rightCollapsed ?? false,
  );
  const [rightPanelWidth, setRightPanelWidth] = useState(
    initialLayout?.rightWidth ?? rightPanelWidthBounds.default,
  );
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [mobileRightPanelOpen, setMobileRightPanelOpen] = useState(false);
  // The desktop panels are CSS-hidden below `md` (left) and `lg` (right), where
  // the drawers below render their own copy. Mounting a hidden copy anyway made
  // phones and tablets run every panel's fetches and refreshes twice. A desktop
  // copy that has been shown stays mounted, so crossing a breakpoint mid-upload
  // never cancels work; the server render assumes desktop, as before.
  const hydrated = useHydrated();
  const leftPanelFits = useMediaQuery("(min-width: 48rem)", true);
  const rightPanelFits = useMediaQuery("(min-width: 64rem)", true);
  const [leftPanelShown, setLeftPanelShown] = useState(false);
  const [rightPanelShown, setRightPanelShown] = useState(false);
  if (hydrated && leftPanelFits && !leftPanelShown) setLeftPanelShown(true);
  if (hydrated && rightPanelFits && !rightPanelShown) setRightPanelShown(true);
  const mountLeftPanel = leftPanelFits || leftPanelShown;
  const mountRightPanel = rightPanelFits || rightPanelShown;

  // A page-owned panel (`onRightPanelClose`) is opened by the page's own
  // toggle, so it ignores the collapsed state documents share, and below `lg`
  // its sheet opens the moment the page turns it on (and closes with it).
  const pageOwnedPanel = Boolean(rightPanel && onRightPanelClose);
  const [pageOwnedShown, setPageOwnedShown] = useState(pageOwnedPanel);
  if (pageOwnedPanel !== pageOwnedShown) {
    setPageOwnedShown(pageOwnedPanel);
    setMobileRightPanelOpen(pageOwnedPanel && hydrated && !rightPanelFits);
  }
  const rightShowsCollapsed = rightCollapsed && !pageOwnedPanel;
  const hideRightPanel = onRightPanelClose ?? toggleRightPanel;
  function changeMobileRightPanel(open: boolean) {
    setMobileRightPanelOpen(open);
    if (!open) onRightPanelClose?.();
  }

  // A `/share` or `/history` command needs the context panel visible so its
  // (otherwise unmounted) contents can receive the command.
  useEffect(() => {
    return subscribeToOpenRightPanel(() => {
      setRightCollapsed((current) => {
        if (current) {
          writeWorkspaceLayoutCookie({
            panelMode,
            leftCollapsed,
            leftWidth: leftPanelWidth,
            rightCollapsed: false,
            rightWidth: rightPanelWidth,
          });
        }
        return false;
      });
      // Below `lg` the context panel is a sheet; on desktop the aside above is
      // enough, and opening the sheet too would cover the page.
      if (!window.matchMedia("(min-width: 1024px)").matches) {
        setMobileRightPanelOpen(true);
      }
    });
  }, [panelMode, leftCollapsed, leftPanelWidth, rightPanelWidth]);

  // The asset library collapses its details panel on a click in empty space.
  useEffect(() => {
    return subscribeToCloseRightPanel(() => {
      setRightCollapsed((current) => {
        if (!current) {
          writeWorkspaceLayoutCookie({
            panelMode,
            leftCollapsed,
            leftWidth: leftPanelWidth,
            rightCollapsed: true,
            rightWidth: rightPanelWidth,
          });
        }
        return true;
      });
      setMobileRightPanelOpen(false);
    });
  }, [panelMode, leftCollapsed, leftPanelWidth, rightPanelWidth]);

  // Persist the full layout to a cookie so the server can render it on the next
  // load. `overrides` carries the values that just changed, since their state
  // setters are async and would otherwise be stale in this closure.
  function persistLayout(overrides: Partial<WorkspaceLayoutState>) {
    writeWorkspaceLayoutCookie({
      panelMode,
      leftCollapsed,
      leftWidth: leftPanelWidth,
      rightCollapsed,
      rightWidth: rightPanelWidth,
      ...overrides,
    });
  }

  function changeMode(mode: WorkspacePanelMode) {
    setPanelMode(mode);
    setLeftCollapsed(false);
    persistLayout({ panelMode: mode, leftCollapsed: false });
  }

  /**
   * Rail icons only switch the left panel; the panels hold the navigation.
   * Clicking the icon of the panel that is already open closes it, so the same
   * icon toggles its panel.
   */
  function selectRailMode(mode: WorkspacePanelMode) {
    if (!leftCollapsed && mode === effectiveMode) {
      toggleLeftPanel();
      return;
    }

    changeMode(mode);
  }

  function toggleLeftPanel() {
    setLeftCollapsed((current) => {
      const next = !current;
      persistLayout({ leftCollapsed: next });
      return next;
    });
  }

  function toggleRightPanel() {
    setRightCollapsed((current) => {
      const next = !current;
      persistLayout({ rightCollapsed: next });
      return next;
    });
  }

  function startPanelResize(
    panel: "left" | "right",
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    const startX = event.clientX;
    const startWidth = panel === "left" ? leftPanelWidth : rightPanelWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    let lastWidth = startWidth;

    function onPointerMove(moveEvent: PointerEvent) {
      const delta = moveEvent.clientX - startX;
      const nextWidth =
        panel === "left"
          ? clampWidth(
              startWidth + delta,
              leftPanelWidthBounds.min,
              leftPanelWidthBounds.max,
            )
          : clampWidth(
              startWidth - delta,
              rightPanelWidthBounds.min,
              rightPanelWidthBounds.max,
            );

      lastWidth = nextWidth;

      if (panel === "left") {
        setLeftPanelWidth(nextWidth);
      } else {
        setRightPanelWidth(nextWidth);
      }
    }

    function onPointerUp() {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      // Persist once at the end of the drag rather than on every move.
      persistLayout(panel === "left" ? { leftWidth: lastWidth } : { rightWidth: lastWidth });
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp, { once: true });
  }

  // A persisted `tasks` mode outlives the extension being switched off; show
  // the file browser rather than an empty panel with no rail icon to leave it.
  const effectiveMode: WorkspacePanelMode =
    panelMode === "tasks" && !tasksEnabled ? "files" : panelMode;

  const activePanel =
    effectiveMode === "files"
      ? filePanel
      : effectiveMode === "docs"
        ? docsPanel
        : effectiveMode === "search"
          ? searchPanel
          : effectiveMode === "gallery"
            ? galleryPanel
            : effectiveMode === "assets"
              ? assetsPanel
              : effectiveMode === "tasks"
                ? tasksPanel
                : effectiveMode === "admin"
                  ? adminPanel
                  : null;

  return (
    <div className="fixed inset-0 flex min-h-0 overflow-hidden bg-background text-foreground pt-safe pb-safe pl-safe pr-safe">
      <WorkspaceIconRail
        mode={effectiveMode}
        collapsed={leftCollapsed}
        onSelect={selectRailMode}
        isAdmin={isAdmin}
        tasksEnabled={tasksEnabled}
      />

      <aside
        className={cn(
          "hidden h-full min-h-0 shrink-0 overflow-hidden border-r border-border/70 bg-sidebar text-sidebar-foreground transition-[width] duration-150 md:block",
        )}
        style={{ width: leftCollapsed ? 0 : leftPanelWidth }}
      >
        {mountLeftPanel ? (
          // Collapsing keeps the panel mounted (uploads and drafts live in it)
          // but tells it to hold refreshes until it is shown again.
          <PanelVisibilityProvider value={!leftCollapsed}>
            {activePanel ?? <PlaceholderPanel mode={effectiveMode} />}
          </PanelVisibilityProvider>
        ) : null}
      </aside>
      {!leftCollapsed ? (
        <ResizeHandle
          label="Resize navigation panel"
          side="left"
          onPointerDown={(event) => startPanelResize("left", event)}
        />
      ) : null}

      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <WorkspaceTabBar
          activePage={activePage}
          initialTabs={initialTabs}
          folderPathByHref={folderPathByHref}
          iconByHref={iconByHref}
          titleByHref={titleByHref}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main ref={mainRef} data-workspace-scroll="" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
            <div
              className={cn(
                "mx-auto flex min-h-full w-full max-w-[1480px] flex-col px-4 py-4 md:px-8 md:py-7",
                contentClassName,
              )}
            >
              {children}
            </div>
          </main>

          {rightPanel ? (
            rightShowsCollapsed ? (
              <aside className="hidden h-full min-h-0 w-9 shrink-0 border-l border-border/70 bg-card/30 lg:flex">
                <button
                  type="button"
                  onClick={toggleRightPanel}
                  className="flex h-11 w-full items-center justify-center text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                  aria-label="Show context panel"
                  title="Show context panel"
                >
                  <PanelRightOpen className="size-4" />
                </button>
              </aside>
            ) : (
              <>
                <ResizeHandle
                  label="Resize context panel"
                  side="right"
                  onPointerDown={(event) => startPanelResize("right", event)}
                />
                <aside
                  className="hidden h-full min-h-0 shrink-0 overflow-hidden border-l border-border/70 bg-card/35 lg:flex lg:flex-col"
                  style={{ width: rightPanelWidth }}
                >
                  <div className="flex h-10 shrink-0 items-center justify-between border-b border-border/70 pl-4 pr-2">
                    <p className="text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                      {rightPanelTitle}
                    </p>
                    <button
                      type="button"
                      onClick={hideRightPanel}
                      className="flex size-7 items-center justify-center rounded text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                      aria-label={onRightPanelClose ? `Close ${rightPanelTitle.toLowerCase()}` : "Hide context panel"}
                      title={onRightPanelClose ? "Close" : "Hide context panel"}
                    >
                      <PanelRightClose className="size-4" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                    {mountRightPanel ? rightPanel : null}
                  </div>
                </aside>
              </>
            )
          ) : null}
        </div>

        {/* Persistent touch chrome: lives outside the scrolling content so it
            never scrolls away, and carries the only entry points to the panels,
            command palette, and settings that mobile has (no icon rail, no
            keyboard shortcuts). */}
        {/* No safe-area padding here: this bar sits inside the root div, which
            already carries `pb-safe`. The fixed drawers below escape that root
            padding and re-apply their own. */}
        <nav
          ref={mobileNavRef}
          aria-label="Workspace actions"
          className="flex shrink-0 items-stretch border-t border-border/70 bg-background/95 md:hidden"
        >
          <MobileActionButton
            icon={PanelLeftOpen}
            label="Panel"
            onClick={() => setMobilePanelOpen(true)}
          />
          <MobileActionButton
            icon={Search}
            label="Search"
            onClick={() => openWorkspaceCommandPalette()}
          />
          <MobileActionButton
            icon={Settings}
            label="Settings"
            onClick={() => openWorkspaceSettings("account")}
          />
          {/* Last, on the right: it opens the panel that slides in from the right. */}
          {rightPanel ? (
            <MobileActionButton
              icon={PanelRightOpen}
              label="Context"
              onClick={() => setMobileRightPanelOpen(true)}
            />
          ) : null}
        </nav>
      </div>

      {/* Tablet band (md–lg): the desktop left rail/panel are visible but the
          context panel is still `lg`-only, so this is its only trigger there. */}
      {rightPanel ? (
        <button
          type="button"
          onClick={() => setMobileRightPanelOpen(true)}
          aria-label="Show context panel"
          title="Show context panel"
          className="fixed bottom-3 right-3 hidden size-8 items-center justify-center rounded-md border border-border/70 bg-background/90 text-muted-foreground shadow-sm transition hover:bg-muted hover:text-foreground md:flex lg:hidden"
        >
          <PanelRightOpen className="size-4" />
        </button>
      ) : null}

      <button
        type="button"
        onClick={toggleLeftPanel}
        aria-label={leftCollapsed ? "Show left panel" : "Hide left panel"}
        className="fixed bottom-3 left-3 hidden size-8 items-center justify-center rounded-md border border-border/70 bg-background/90 text-muted-foreground shadow-sm transition hover:bg-muted hover:text-foreground md:flex"
      >
        {leftCollapsed ? (
          <PanelLeftOpen className="size-4" />
        ) : (
          <PanelLeftClose className="size-4" />
        )}
      </button>

      <button
        type="button"
        onClick={() => openWorkspaceSettings("account")}
        aria-label="Settings"
        title="Settings"
        className="fixed bottom-14 left-3 hidden size-8 items-center justify-center rounded-md border border-border/70 bg-background/90 text-muted-foreground shadow-sm transition hover:bg-muted hover:text-foreground md:flex"
      >
        <Settings className="size-4" />
      </button>

      <Sheet open={mobilePanelOpen} onOpenChange={setMobilePanelOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-[min(20rem,86vw)] max-w-none gap-0 border-border/70 bg-sidebar p-0 pl-safe pt-safe text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border/70 p-2">
            {railItems(isAdmin, tasksEnabled).map((item) => {
              const Icon = item.icon;
              const active = effectiveMode === item.mode;

              return (
                <button
                  key={item.label}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={active}
                  onClick={() => changeMode(item.mode)}
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    active && "bg-sidebar-accent text-sidebar-accent-foreground",
                  )}
                >
                  <Icon className="size-4" />
                </button>
              );
            })}
          </div>
          {/* Following a link from a panel closes the drawer, like any nav. */}
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe"
            onClickCapture={(event) => {
              if ((event.target as HTMLElement).closest("a[href]")) {
                setMobilePanelOpen(false);
              }
            }}
          >
            {activePanel ?? <PlaceholderPanel mode={effectiveMode} />}
          </div>
        </SheetContent>
      </Sheet>

      {rightPanel ? (
        <Sheet open={mobileRightPanelOpen} onOpenChange={changeMobileRightPanel}>
          <SheetContent
            side="right"
            showCloseButton={false}
            className="w-[min(24rem,90vw)] max-w-none gap-0 border-border/70 bg-card p-0 pr-safe pt-safe text-card-foreground"
          >
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 pl-4 pr-2">
              <SheetTitle className="min-w-0 flex-1 truncate font-sans text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                {rightPanelTitle}
              </SheetTitle>
              {/* The sheet covers nearly the whole phone screen: a tap outside is no way out. */}
              <SheetClose
                aria-label={`Close ${rightPanelTitle ?? "panel"}`}
                className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <X className="size-4" />
              </SheetClose>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">
              {rightPanel}
            </div>
          </SheetContent>
        </Sheet>
      ) : null}

      <WorkspaceCommandPalette />
      {tasksEnabled ? (
        <>
          <CaptureSavedRefresh />
          <MoveTasksDialogHost />
          <QuickAddTaskDialogHost />
        </>
      ) : null}
    </div>
  );
}

function MobileActionButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Files;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[0.6rem] font-medium text-muted-foreground transition hover:bg-muted/50 hover:text-foreground active:bg-muted"
    >
      <Icon className="size-5" />
      {label}
    </button>
  );
}

function ResizeHandle({
  label,
  side,
  onPointerDown,
}: {
  label: string;
  side: "left" | "right";
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      onPointerDown={onPointerDown}
      className={cn(
        "group hidden w-1 shrink-0 cursor-col-resize items-center justify-center bg-transparent transition hover:bg-primary/15 md:flex",
        side === "right" ? "lg:flex md:hidden" : null,
      )}
    >
      <GripVertical className="size-3 text-transparent transition group-hover:text-primary/80" />
    </div>
  );
}

function PlaceholderPanel({ mode }: { mode: WorkspacePanelMode }) {
  const labels: Record<WorkspacePanelMode, { title: string; body: string }> = {
    files: { title: "Files", body: "Your documents live here." },
    search: { title: "Search", body: "Global search will land here." },
    gallery: { title: "Gallery", body: "Public content browsing is next." },
    assets: { title: "Assets", body: "Uploaded images and files live here." },
    docs: { title: "Docs", body: "Official guide navigation will land here." },
    tasks: { title: "Tasks", body: "Your agenda lives here." },
    admin: { title: "Admin", body: "Moderation and docs publishing tools." },
  };
  const label = labels[mode];

  return (
    <div className="p-3">
      <p className="text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        {label.title}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">{label.body}</p>
    </div>
  );
}
