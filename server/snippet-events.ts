import "server-only";

import { revalidatePath } from "next/cache";

import { publishLiveEvent } from "@/server/live-events";

/**
 * The live notices a snippet write sends, shared by the server actions
 * (`server/snippets-actions.ts`) and the MCP snippet tools
 * (`lib/mcp/snippet-tools.ts`), so a change from either reaches open tabs the
 * same way. Call them only after a write that succeeded.
 */

/**
 * Tells the user's other open tabs that their snippets (or a document's
 * attached ones) changed: the `settings` live topic
 * (docs/29_LIVE_UPDATES_PLAN.md §2.3), on which they re-read the settings
 * modal and re-render the page, attached snippet CSS included.
 */
export async function announceSnippetsChanged(userId: string): Promise<void> {
  await publishLiveEvent({ topic: "settings", ids: ["snippets"], users: [userId] });
}

/**
 * Tells everyone who can read these documents that the snippet CSS applied to
 * them changed (the `styles` live topic): their open document pages
 * re-render with it (`LiveRouteRefresh` on the document page). The audience is
 * resolved from the ids, as for `docs`. `revalidate` also drops the cached
 * document routes, as attaching, detaching and reordering always did.
 */
export async function announceDocumentStylesChanged(
  documentIds: readonly string[],
  options: { revalidate?: boolean } = {},
): Promise<void> {
  if (documentIds.length === 0) return;
  if (options.revalidate) {
    for (const documentId of documentIds) revalidatePath(`/docs/${documentId}`);
  }
  await publishLiveEvent({ topic: "styles", ids: documentIds });
}
