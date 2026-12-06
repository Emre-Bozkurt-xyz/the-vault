import "server-only";

import type { WorkspacePublicDocumentItem } from "@/components/workspace/workspace-types";
import { listPublicDocuments } from "@/server/documents";

type PublicDocumentRow = Awaited<ReturnType<typeof listPublicDocuments>>[number];

/**
 * One public document as the workspace lists it (gallery panel, search panel's
 * public group): where it opens, who wrote it, its tags and stats. Shared by
 * the workspace snapshot and `GET /api/workspace/public-documents` so the
 * server-rendered list and the live refetch can never disagree.
 */
export function toWorkspacePublicDocumentItem(
  document: Pick<
    PublicDocumentRow,
    "id" | "title" | "publicSlug" | "updatedAt" | "ownerName" | "ownerUsername" | "tags" | "stats"
  >,
): WorkspacePublicDocumentItem {
  return {
    id: document.id,
    title: document.title,
    href: document.publicSlug ? `/workspace/public/${document.publicSlug}` : "/gallery",
    publicSlug: document.publicSlug,
    updatedAt: document.updatedAt,
    ownerName: document.ownerName,
    ownerUsername: document.ownerUsername,
    tags: document.tags,
    stats: document.stats,
  };
}

/**
 * Every public document, metadata only, as `viewerId` sees it (stats carry
 * whether they liked each one). Public documents are visible to every signed-in
 * user, so the viewer only shapes `viewerHasLiked`.
 */
export async function listWorkspacePublicDocuments(viewerId: string): Promise<WorkspacePublicDocumentItem[]> {
  const rows = await listPublicDocuments({ userId: viewerId, body: "none" });
  return rows.map(toWorkspacePublicDocumentItem);
}
