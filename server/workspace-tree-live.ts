import "server-only";

import { documentAudience, folderAudience } from "@/server/live-audience";
import { publishLiveEvent } from "@/server/live-events";

/**
 * Live notices for the workspace file tree (docs/29_LIVE_UPDATES_PLAN.md §2.3,
 * step 3). Every write that changes what anyone's Files panel shows calls one
 * of these after it commits; they never throw, so a lost notice only costs
 * staleness until the next refetch.
 *
 * The listener resolves who hears a `docs`/`folders` notice from the ids, but
 * only against the world after the write. A write that can take visibility
 * away captures its audience first ({@link documentAudienceBefore},
 * {@link folderAudienceBefore}) and passes it as `users`.
 */

type Recipients = { users?: readonly string[] };

export async function publishDocumentsChanged(
  documentIds: readonly string[],
  { users }: Recipients = {},
): Promise<void> {
  if (documentIds.length === 0 && !users?.length) return;
  await publishLiveEvent({
    topic: "docs",
    ...(documentIds.length ? { ids: documentIds } : {}),
    ...(users?.length ? { users } : {}),
  });
}

export async function publishFoldersChanged(
  folderIds: readonly string[],
  { users }: Recipients = {},
): Promise<void> {
  if (folderIds.length === 0 && !users?.length) return;
  await publishLiveEvent({
    topic: "folders",
    ...(folderIds.length ? { ids: folderIds } : {}),
    ...(users?.length ? { users } : {}),
  });
}

/**
 * A document was published or unpublished: its tree row changes (visibility,
 * the Published section) and so does every gallery.
 */
export async function publishDocumentVisibilityChanged(documentId: string): Promise<void> {
  await publishDocumentsChanged([documentId]);
  await publishLiveEvent({ topic: "public", ids: [documentId], all: true });
}

/** Who can see these documents right now; [] when that cannot be worked out. */
export async function documentAudienceBefore(documentIds: readonly string[]): Promise<string[]> {
  try {
    return await documentAudience(documentIds);
  } catch (error) {
    console.error("[workspace-tree-live] could not resolve a document audience", error);
    return [];
  }
}

/** Who can see these folders or anything beneath them right now. */
export async function folderAudienceBefore(folderIds: readonly string[]): Promise<string[]> {
  try {
    return await folderAudience(folderIds);
  } catch (error) {
    console.error("[workspace-tree-live] could not resolve a folder audience", error);
    return [];
  }
}

/** Body-only saves announce a document at most this often per process. */
export const bodySaveNoticeIntervalMs = 60_000;

const lastBodySaveNoticeAt = new Map<string, number>();

/**
 * A save changed a document's body (and so its `updatedAt`, which orders the
 * tree and the recents). Typing saves often, so this is throttled per
 * document, as the collab server does for live sessions; a save that changed
 * the title or icon passes `treeChanged` and is announced at once.
 */
export async function publishDocumentSaved(
  documentId: string,
  { treeChanged }: { treeChanged: boolean },
): Promise<void> {
  const now = Date.now();
  const last = lastBodySaveNoticeAt.get(documentId) ?? 0;
  if (!treeChanged && now - last < bodySaveNoticeIntervalMs) return;

  lastBodySaveNoticeAt.set(documentId, now);
  if (lastBodySaveNoticeAt.size > 5_000) {
    for (const [id, at] of lastBodySaveNoticeAt) {
      if (now - at >= bodySaveNoticeIntervalMs) lastBodySaveNoticeAt.delete(id);
    }
  }
  await publishDocumentsChanged([documentId]);
}
