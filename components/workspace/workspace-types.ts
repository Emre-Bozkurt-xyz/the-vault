import type { LucideIcon } from "lucide-react";

export type WorkspacePageType =
  | "new"
  | "document"
  | "public"
  | "guide"
  | "gallery"
  | "assets"
  | "tasks"
  | "snippets"
  | "settings"
  | "admin";

export type WorkspacePageDescriptor = {
  type: WorkspacePageType;
  title: string;
  href: string;
};

export type WorkspaceTab = WorkspacePageDescriptor & {
  id: string;
};

/**
 * The active document's identity and capabilities, surfaced to the command
 * palette so document-scoped slash commands (publish, archive, …) know which
 * document they act on and which actions the viewer is allowed to run.
 */
export type ActiveDocumentCommandContext = {
  id: string;
  title: string;
  visibility: "private" | "public";
  publicSlug: string | null;
  canEdit: boolean;
  canShare: boolean;
  canPublish: boolean;
  canDelete: boolean;
  /** The viewer owns the document, so may attach CSS snippets to it. */
  canStyle: boolean;
  /**
   * Extensions this viewer enabled and can author with here (empty without
   * edit access). The palette lists their editor commands that do not insert.
   */
  authoringExtensionIds: string[];
};

export type WorkspaceLayoutState = {
  panelMode: WorkspacePanelMode;
  leftCollapsed: boolean;
  leftWidth: number;
  rightCollapsed: boolean;
  rightWidth: number;
};

export type WorkspaceDocumentItem = {
  id: string;
  title: string;
  href: string;
  updatedAt: Date;
  visibility?: "private" | "public";
  role?: "owner" | "editor" | "viewer";
  folderId?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  ownerUsername?: string | null;
  viaFolderName?: string | null;
  /** The page's icon (frontmatter `icon:`), shown in place of the file glyph. */
  icon?: string | null;
};

export type WorkspaceArchivedItem = {
  id: string;
  title: string;
  deletedAt: Date;
  /** The row's `updatedAt`; the live tree's stale-response guard. */
  updatedAt?: Date;
};

export type WorkspaceFolderItem = {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  /**
   * The folder's server `updatedAt` (epoch ms) when it was read: the live
   * tree's stale-response guard, as for documents. Absent on local records.
   */
  version?: number;
};

export type WorkspaceSharedFolderItem = {
  id: string;
  name: string;
  parentId: string | null;
  ownerId: string;
  ownerName: string | null;
  ownerUsername: string | null;
  role: "editor" | "viewer";
  /**
   * The folder's server `updatedAt` (epoch ms) when it was read: the live
   * tree's stale-response guard, as for documents. Absent on local records.
   */
  version?: number;
};

export type WorkspacePublicDocumentItem = {
  id: string;
  title: string;
  href: string;
  publicSlug: string | null;
  updatedAt: Date;
  ownerName: string | null;
  ownerUsername: string | null;
  tags: string[];
  stats: {
    likeCount: number;
    viewCount: number;
    viewerHasLiked: boolean;
    score: number;
    trendingScore: number;
  };
};

export type WorkspaceGuideItem = {
  id: string;
  slug: string;
  title: string;
  category: string;
  href: string;
};

export type WorkspaceGuideGroup = {
  category: string;
  docs: WorkspaceGuideItem[];
};

/**
 * A document owned by a service-managed group, surfaced under the workspace
 * file browser's "Services" section (docs/DEN_EMBED_BRIDGE.md §C, "Design
 * settled" — Service -> Group -> Documents, read-only in Vault).
 */
export type WorkspaceServiceDocumentItem = {
  id: string;
  title: string;
  href: string;
  updatedAt: Date;
};

export type WorkspaceServiceGroupItem = {
  id: string;
  name: string;
  documents: WorkspaceServiceDocumentItem[];
};

export type WorkspaceServiceItem = {
  id: string;
  slug: string;
  displayName: string;
  icon: string | null;
  groups: WorkspaceServiceGroupItem[];
};

export type WorkspaceNavItem = {
  label: string;
  href?: string;
  icon: LucideIcon;
  mode?: WorkspacePanelMode;
  adminOnly?: boolean;
};

export type WorkspacePanelMode =
  | "files"
  | "search"
  | "gallery"
  | "assets"
  | "docs"
  | "tasks"
  | "admin";
