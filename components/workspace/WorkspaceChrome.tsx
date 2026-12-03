"use client";

import { NewDocumentDialog } from "@/components/workspace/NewDocumentDialog";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { buildDocumentFolderPaths } from "@/lib/folder-paths";
import { subscribeToWorkspaceNavigation } from "@/lib/workspace-navigation";
import { WorkspaceDocsPanel } from "@/components/workspace/WorkspaceDocsPanel";
import { WorkspaceFileBrowser } from "@/components/workspace/WorkspaceFileBrowser";
import { WorkspaceGalleryPanel } from "@/components/workspace/WorkspaceGalleryPanel";
import { WorkspaceSearchPanel } from "@/components/workspace/WorkspaceSearchPanel";
import { WorkspaceTasksPanel } from "@/components/workspace/WorkspaceTasksPanel";
import { WorkspaceAdminPanel } from "@/components/workspace/WorkspaceAdminPanel";
import { WorkspaceAssetsPanel } from "@/components/workspace/WorkspaceAssetsPanel";
import { VaultWorkspaceShell } from "@/components/workspace/VaultWorkspaceShell";
import {
  subscribeToWorkspaceDocumentChanges,
  subscribeToWorkspaceDocumentRemovals,
} from "@/components/workspace/workspace-events";
import type {
  ActiveDocumentCommandContext,
  WorkspaceArchivedItem,
  WorkspaceDocumentItem,
  WorkspaceFolderItem,
  WorkspaceGuideGroup,
  WorkspaceLayoutState,
  WorkspacePageDescriptor,
  WorkspacePublicDocumentItem,
  WorkspaceServiceItem,
  WorkspaceSharedFolderItem,
  WorkspaceTab,
} from "@/components/workspace/workspace-types";

type WorkspaceChromeData = {
  profile: {
    email?: string | null;
    image?: string | null;
    nickname?: string | null;
    role?: string | null;
    username?: string | null;
  };
  layout: Partial<WorkspaceLayoutState>;
  tabs: WorkspaceTab[];
  owned: WorkspaceDocumentItem[];
  shared: WorkspaceDocumentItem[];
  published: WorkspaceDocumentItem[];
  archived: WorkspaceArchivedItem[];
  binRetentionDays: number | null;
  /** Saved "ask before Move to Bin" preference; see `useConfirmMoveToBin`. */
  confirmMoveToBin: boolean;
  /** Documents pinned to the top of the Files panel (`workspace/pinned`). */
  pinnedDocumentIds: string[];
  folders: WorkspaceFolderItem[];
  sharedFolders: WorkspaceSharedFolderItem[];
  services: WorkspaceServiceItem[];
  publicDocuments: WorkspacePublicDocumentItem[];
  guideGroups: WorkspaceGuideGroup[];
  /** Whether the `vault.tasks` extension is on for this user. */
  tasksEnabled: boolean;
};

type WorkspaceChromeContextValue = {
  setActivePage: (page: WorkspacePageDescriptor) => void;
  setRightPanel: (panel: ReactNode | null, title?: string, onClose?: () => void) => void;
  upsertDocument: (document: WorkspaceDocumentItem) => void;
  activeDocument: ActiveDocumentCommandContext | null;
  setActiveDocument: (document: ActiveDocumentCommandContext | null) => void;
  recentPages: WorkspacePageDescriptor[];
  isAdmin: boolean;
  tasksEnabled: boolean;
  confirmMoveToBin: boolean;
};

const WorkspaceChromeContext =
  createContext<WorkspaceChromeContextValue | null>(null);

/**
 * The active document's command context, or null when the foreground page is
 * not an editable document. Consumed by the command palette.
 */
export function useActiveDocumentCommand(): ActiveDocumentCommandContext | null {
  return useContext(WorkspaceChromeContext)?.activeDocument ?? null;
}

/** Recently opened workspace pages, most-recent first. Consumed by the palette. */
export function useRecentWorkspacePages(): WorkspacePageDescriptor[] {
  return useContext(WorkspaceChromeContext)?.recentPages ?? [];
}

/** Whether the `vault.tasks` extension is on. Gates `/task` in the palette. */
export function useWorkspaceTasksEnabled(): boolean {
  return useContext(WorkspaceChromeContext)?.tasksEnabled ?? false;
}

/** The server-rendered "ask before Move to Bin" preference (true outside the workspace). */
export function useSavedConfirmMoveToBin(): boolean {
  return useContext(WorkspaceChromeContext)?.confirmMoveToBin ?? true;
}

/** Whether the signed-in user is an admin. Gates admin-only palette commands. */
export function useWorkspaceIsAdmin(): boolean {
  return useContext(WorkspaceChromeContext)?.isAdmin ?? false;
}

export function WorkspaceChrome({
  workspace,
  children,
}: {
  workspace: WorkspaceChromeData;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Navigation requested from outside the router's React tree (Live-mode
  // block widgets); see `lib/workspace-navigation.ts`.
  useEffect(() => subscribeToWorkspaceNavigation((href) => router.push(href)), [router]);
  const currentHref = useMemo(() => {
    const query = searchParams.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, searchParams]);
  const fallbackPage = useMemo(
    () => inferWorkspacePage(currentHref, workspace),
    [currentHref, workspace],
  );
  const [activePage, setActivePage] =
    useState<WorkspacePageDescriptor>(fallbackPage);
  const [rightPanelState, setRightPanelState] = useState<{
    panel: ReactNode | null;
    title?: string;
    onClose?: () => void;
  }>({ panel: null });
  const setRightPanel = useCallback(
    (panel: ReactNode | null, title?: string, onClose?: () => void) =>
      setRightPanelState({ panel, title, onClose }),
    [],
  );
  const [activeDocument, setActiveDocument] =
    useState<ActiveDocumentCommandContext | null>(null);
  const [recentPages, setRecentPages] = useState<WorkspacePageDescriptor[]>(
    () => seedRecentPages(workspace.tabs),
  );
  const [workspaceState, setWorkspaceState] = useState(workspace);

  // The command palette shows these on an empty query. Each navigation moves its
  // page to the front, so the list reflects last-opened order within the session
  // (seeded from the persisted tab order on load).
  const handleSetActivePage = useCallback((page: WorkspacePageDescriptor) => {
    setActivePage(page);
    setRecentPages((current) => {
      const next = dedupePagesByHref([page, ...current]).slice(0, maxRecentPages);
      // Returning the same reference when nothing changed keeps the context
      // value stable, so this setter can't feed back into a render loop.
      return samePageOrder(current, next) ? current : next;
    });
  }, []);
  const isAdmin = workspace.profile.role === "admin";
  const baseCurrentHref = currentHref.split("?")[0] ?? currentHref;
  // Folder paths for the tab-bar hover hint. Owned and shared folders share one
  // lookup so a document reached through a shared folder still shows where it
  // lives; a folder the viewer cannot see contributes nothing (see
  // `buildDocumentFolderPaths`).
  const folderPathByHref = useMemo(
    () =>
      buildDocumentFolderPaths(
        [...workspaceState.folders, ...workspaceState.sharedFolders],
        [...workspaceState.owned, ...workspaceState.shared],
      ),
    [
      workspaceState.folders,
      workspaceState.sharedFolders,
      workspaceState.owned,
      workspaceState.shared,
    ],
  );

  const iconByHref = useMemo(() => {
    const icons = new Map<string, string>();
    for (const doc of [...workspaceState.owned, ...workspaceState.shared]) {
      if (doc.icon) icons.set(doc.href.split("?")[0] ?? doc.href, doc.icon);
    }
    return icons;
  }, [workspaceState.owned, workspaceState.shared]);

  useEffect(() => {
    setWorkspaceState(workspace);
  }, [workspace]);

  const upsertDocument = useMemo(
    () => (document: WorkspaceDocumentItem) => {
      setWorkspaceState((current) => applyDocumentChange(current, {
        ...document,
        updatedAt: document.updatedAt.toISOString(),
      }));
    },
    [],
  );

  useEffect(() => {
    return subscribeToWorkspaceDocumentChanges((detail) => {
      setWorkspaceState((current) => applyDocumentChange(current, detail));

      const detailHref = detail.href?.split("?")[0];

      if (detailHref && detailHref === baseCurrentHref && detail.title) {
        setActivePage((current) => ({
          ...current,
          title: detail.title ?? current.title,
          href: current.href || detail.href || currentHref,
        }));
      }
    });
  }, [baseCurrentHref, currentHref]);

  useEffect(() => {
    return subscribeToWorkspaceDocumentRemovals(({ id }) => {
      setWorkspaceState((current) => removeDocumentFromWorkspace(current, id));
    });
  }, []);

  const contextValue = useMemo(
    () => ({
      setActivePage: handleSetActivePage,
      setRightPanel,
      upsertDocument,
      activeDocument,
      setActiveDocument,
      recentPages,
      isAdmin,
      tasksEnabled: workspaceState.tasksEnabled,
      confirmMoveToBin: workspaceState.confirmMoveToBin,
    }),
    [
      handleSetActivePage,
      setRightPanel,
      upsertDocument,
      activeDocument,
      recentPages,
      isAdmin,
      workspaceState.tasksEnabled,
      workspaceState.confirmMoveToBin,
    ],
  );

  return (
    <WorkspaceChromeContext.Provider value={contextValue}>
      <VaultWorkspaceShell
        activePage={activePage}
        isAdmin={isAdmin}
        defaultPanelMode={defaultPanelModeForHref(currentHref)}
        initialLayout={workspace.layout}
        initialTabs={workspace.tabs}
        folderPathByHref={folderPathByHref}
        iconByHref={iconByHref}
        contentClassName="max-w-none px-0 py-0 md:px-0 md:py-0"
        filePanel={
          <WorkspaceFileBrowser
            owned={workspaceState.owned}
            shared={workspaceState.shared}
            published={workspaceState.published}
            archived={workspaceState.archived}
            binRetentionDays={workspaceState.binRetentionDays}
            folders={workspaceState.folders}
            sharedFolders={workspaceState.sharedFolders}
            services={workspaceState.services}
            pinnedDocumentIds={workspaceState.pinnedDocumentIds}
            activeHref={currentHref.split("?")[0]}
          />
        }
        docsPanel={
          <WorkspaceDocsPanel
            docs={workspaceState.guideGroups}
          />
        }
        searchPanel={
          <WorkspaceSearchPanel
            owned={workspaceState.owned}
            shared={workspaceState.shared}
            publicDocuments={workspaceState.publicDocuments}
            guideGroups={workspaceState.guideGroups}
          />
        }
        galleryPanel={
          <WorkspaceGalleryPanel
            publicDocuments={workspaceState.publicDocuments}
          />
        }
        assetsPanel={<WorkspaceAssetsPanel />}
        tasksEnabled={workspaceState.tasksEnabled}
        tasksPanel={<WorkspaceTasksPanel />}
        adminPanel={<WorkspaceAdminPanel isAdmin={isAdmin} />}
        rightPanel={rightPanelState.panel}
        rightPanelTitle={rightPanelState.title}
        onRightPanelClose={rightPanelState.onClose}
      >
        {children}
      </VaultWorkspaceShell>
      <NewDocumentDialog folders={workspaceState.folders} documents={workspaceState.owned} />
    </WorkspaceChromeContext.Provider>
  );
}

export function WorkspacePageRegistration({
  page,
  rightPanel,
  rightPanelTitle,
  onRightPanelClose,
  documentItem,
  documentCommand,
}: {
  page: WorkspacePageDescriptor;
  rightPanel?: ReactNode;
  /** Heading of the right panel; defaults to "Context". */
  rightPanelTitle?: string;
  /**
   * Makes the right panel the page's own toggle (the asset library's
   * Details): it shows whenever registered, ignoring the shared collapsed
   * state, and its hide button calls this instead. Keep it stable.
   */
  onRightPanelClose?: () => void;
  documentItem?: WorkspaceDocumentItem;
  documentCommand?: ActiveDocumentCommandContext;
}) {
  const context = useContext(WorkspaceChromeContext);

  useEffect(() => {
    context?.setActivePage(page);
    context?.setRightPanel(rightPanel ?? null, rightPanelTitle, onRightPanelClose);
    context?.setActiveDocument(documentCommand ?? null);

    if (documentItem) {
      context?.upsertDocument(documentItem);
    }

    return () => {
      context?.setRightPanel(null);
      context?.setActiveDocument(null);
    };
  }, [context, documentCommand, documentItem, onRightPanelClose, page, rightPanel, rightPanelTitle]);

  return null;
}

const maxRecentPages = 12;

/** Seeds recency from the persisted tabs (last appended = most recently used). */
function seedRecentPages(tabs: WorkspaceTab[]): WorkspacePageDescriptor[] {
  return dedupePagesByHref(
    [...tabs].reverse().map((tab) => ({
      type: tab.type,
      title: tab.title,
      href: tab.href,
    })),
  ).slice(0, maxRecentPages);
}

/** True when both lists hold the same page hrefs and titles in the same order. */
function samePageOrder(
  a: WorkspacePageDescriptor[],
  b: WorkspacePageDescriptor[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }

  return a.every(
    (page, index) =>
      page.href === b[index]?.href && page.title === b[index]?.title,
  );
}

function dedupePagesByHref(
  pages: WorkspacePageDescriptor[],
): WorkspacePageDescriptor[] {
  const seen = new Set<string>();
  const next: WorkspacePageDescriptor[] = [];

  for (const page of pages) {
    if (!page.href || seen.has(page.href)) {
      continue;
    }

    seen.add(page.href);
    next.push(page);
  }

  return next;
}

function applyDocumentChange(
  workspace: WorkspaceChromeData,
  detail: {
    id: string;
    title?: string;
    href?: string;
    updatedAt?: string;
    visibility?: "private" | "public";
    role?: "owner" | "editor" | "viewer";
    folderId?: string | null;
    icon?: string | null;
  },
): WorkspaceChromeData {
  const updateList = (items: WorkspaceDocumentItem[]) => {
    let found = false;
    let changed = false;
    const nextItems = items.map((item) => {
      if (item.id !== detail.id) {
        return item;
      }

      found = true;
      const merged = mergeDocumentItem(item, detail);
      if (sameDocumentItem(item, merged)) {
        return item;
      }
      changed = true;
      return merged;
    });

    return { items: changed ? nextItems : items, found, changed };
  };
  const owned = updateList(workspace.owned);
  const shared = updateList(workspace.shared);

  // Every opened document re-announces itself; when nothing about it changed,
  // keep the same lists so the side panels and tab paths do not rebuild.
  if ((owned.found || shared.found) && !owned.changed && !shared.changed) {
    return workspace;
  }
  const shouldBeOwned = detail.role === "owner" || (!owned.found && !shared.found);
  const shouldBeShared =
    detail.role === "editor" || detail.role === "viewer" || shared.found;
  let nextOwned = owned.items;
  let nextShared = shared.items;

  if (!owned.found && !shared.found) {
    const item = createDocumentItemFromChange(detail);

    if (shouldBeShared && !shouldBeOwned) {
      nextShared = [item, ...nextShared];
    } else {
      nextOwned = [item, ...nextOwned];
    }
  }

  nextOwned = sortDocumentsByUpdatedAt(nextOwned);
  nextShared = sortDocumentsByUpdatedAt(nextShared);

  return {
    ...workspace,
    owned: nextOwned,
    shared: nextShared,
    published: nextOwned.filter(
      (document) =>
        document.visibility === "public" && document.role === "owner",
    ),
  };
}

function removeDocumentFromWorkspace(
  workspace: WorkspaceChromeData,
  documentId: string,
): WorkspaceChromeData {
  const removedOwned = workspace.owned.find((item) => item.id === documentId);
  const owned = workspace.owned.filter((item) => item.id !== documentId);
  const shared = workspace.shared.filter((item) => item.id !== documentId);

  // Archiving an owned document moves it into the Bin; reflect that optimistically
  // so the section updates without a round-trip (a reload reconciles from server).
  const archived =
    removedOwned && !workspace.archived.some((item) => item.id === documentId)
      ? [
          { id: removedOwned.id, title: removedOwned.title, deletedAt: new Date() },
          ...workspace.archived,
        ]
      : workspace.archived;

  return {
    ...workspace,
    owned,
    shared,
    archived,
    published: workspace.published.filter((item) => item.id !== documentId),
  };
}

function sameDocumentItem(a: WorkspaceDocumentItem, b: WorkspaceDocumentItem) {
  return (
    a.title === b.title &&
    a.href === b.href &&
    new Date(a.updatedAt).getTime() === new Date(b.updatedAt).getTime() &&
    a.visibility === b.visibility &&
    a.role === b.role &&
    a.folderId === b.folderId &&
    a.icon === b.icon
  );
}

function mergeDocumentItem(
  item: WorkspaceDocumentItem,
  detail: {
    title?: string;
    href?: string;
    updatedAt?: string;
    visibility?: "private" | "public";
    role?: "owner" | "editor" | "viewer";
    folderId?: string | null;
    icon?: string | null;
  },
): WorkspaceDocumentItem {
  return {
    ...item,
    title: detail.title ?? item.title,
    href: detail.href ?? item.href,
    updatedAt: detail.updatedAt ? new Date(detail.updatedAt) : item.updatedAt,
    visibility: detail.visibility ?? item.visibility,
    role: detail.role ?? item.role,
    folderId: detail.folderId !== undefined ? detail.folderId : item.folderId,
    icon: detail.icon !== undefined ? detail.icon : item.icon,
  };
}

function createDocumentItemFromChange(detail: {
  id: string;
  title?: string;
  href?: string;
  updatedAt?: string;
  visibility?: "private" | "public";
  role?: "owner" | "editor" | "viewer";
  folderId?: string | null;
  icon?: string | null;
}): WorkspaceDocumentItem {
  return {
    id: detail.id,
    title: detail.title?.trim() || "Untitled document",
    href: detail.href ?? `/docs/${detail.id}`,
    updatedAt: detail.updatedAt ? new Date(detail.updatedAt) : new Date(),
    visibility: detail.visibility ?? "private",
    role: detail.role ?? "owner",
    folderId: detail.folderId ?? null,
    icon: detail.icon ?? null,
  };
}

function sortDocumentsByUpdatedAt(items: WorkspaceDocumentItem[]) {
  return [...items].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

function inferWorkspacePage(
  href: string,
  workspace: WorkspaceChromeData,
): WorkspacePageDescriptor {
  const pathname = href.split("?")[0] ?? href;
  const document = [...workspace.owned, ...workspace.shared].find(
    (item) => item.href === pathname,
  );
  const publicDocument = workspace.publicDocuments.find(
    (item) => item.href === pathname,
  );

  if (document) {
    return {
      type: "document",
      title: document.title,
      href,
    };
  }

  if (publicDocument) {
    return {
      type: "public",
      title: publicDocument.title,
      href,
    };
  }

  if (pathname === "/workspace") {
    return { type: "new", title: "New tab", href };
  }

  if (pathname === "/gallery") {
    return { type: "gallery", title: "Gallery", href: pathname };
  }

  if (pathname === "/assets") {
    return { type: "assets", title: "Assets", href: pathname };
  }

  if (pathname === "/tasks") {
    return { type: "tasks", title: "Tasks", href: pathname };
  }

  if (pathname === "/snippets") {
    return { type: "snippets", title: "Snippets", href: pathname };
  }

  if (pathname === "/dashboard/settings") {
    return { type: "settings", title: "Settings", href };
  }

  if (pathname === "/dashboard/friends") {
    return { type: "settings", title: "Friends", href };
  }

  if (pathname === "/dashboard/admin") {
    return { type: "admin", title: "Admin", href };
  }

  if (pathname === "/dashboard/admin/users") {
    return { type: "admin", title: "Users", href };
  }

  if (pathname === "/dashboard/admin/docs") {
    return { type: "admin", title: "Official docs", href };
  }

  if (pathname === "/dashboard/admin/tags") {
    return { type: "admin", title: "Tags", href };
  }

  if (pathname === "/dashboard/admin/tiers") {
    return { type: "admin", title: "Tiers", href };
  }

  if (pathname === "/dashboard/admin/assets") {
    return { type: "admin", title: "Assets", href };
  }

  if (pathname?.startsWith("/dashboard/admin/docs/")) {
    return { type: "admin", title: "Edit official doc", href };
  }

  return { type: "new", title: "Vault", href };
}

function defaultPanelModeForHref(href: string) {
  const pathname = href.split("?")[0] ?? href;

  if (pathname.startsWith("/dashboard/admin")) {
    return "admin";
  }

  if (pathname === "/gallery") {
    return "gallery";
  }

  if (pathname === "/assets") {
    return "assets";
  }

  if (pathname.startsWith("/workspace/public/")) {
    return "gallery";
  }

  if (pathname === "/docs" || pathname.startsWith("/docs/guides/")) {
    return "docs";
  }

  return "files";
}
