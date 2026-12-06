import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import type { WorkspacePublicDocumentItem } from "@/components/workspace/workspace-types";
import { liveKeys } from "@/lib/live/query-keys";

/** Where the list is refetched from (`app/api/workspace/public-documents`). */
export const publicDocumentsUrl = "/api/workspace/public-documents";

const publicDocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  href: z.string(),
  publicSlug: z.string().nullable(),
  updatedAt: z.coerce.date(),
  ownerName: z.string().nullable(),
  ownerUsername: z.string().nullable(),
  tags: z.array(z.string()),
  stats: z.object({
    likeCount: z.number(),
    viewCount: z.number(),
    viewerHasLiked: z.boolean(),
    score: z.number(),
    trendingScore: z.number(),
  }),
});

const responseSchema = z.object({ documents: z.array(publicDocumentSchema) });

/** Fetches the viewer's public-document list; dates come back as `Date`s. */
export async function fetchPublicDocuments(signal?: AbortSignal): Promise<WorkspacePublicDocumentItem[]> {
  const response = await fetch(publicDocumentsUrl, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Public documents request failed (${response.status})`);
  return responseSchema.parse(await response.json()).documents;
}

/**
 * The public documents (gallery panel, search panel's public group), live:
 * seeded with the server-rendered list, refetched when the `public` topic
 * changes (`lib/live/bindings/social.ts`, docs/29_LIVE_UPDATES_PLAN.md §2.3).
 *
 * Call it in the component that shows the list, not above it: a refetch only
 * runs while some mounted view uses the list, and a hidden panel's list is just
 * marked stale and refetched when it shows. Needs `LiveProvider` above it.
 */
export function useLivePublicDocuments(
  initial: WorkspacePublicDocumentItem[],
): WorkspacePublicDocumentItem[] {
  const { data } = useQuery({
    queryKey: liveKeys.publicDocuments(),
    queryFn: ({ signal }) => fetchPublicDocuments(signal),
    initialData: initial,
  });
  return data;
}
