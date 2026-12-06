"use server";

import { revalidatePath } from "next/cache";

import { SNIPPET_LIMITS } from "@/lib/config/snippet-limits";
import { checkRateLimit } from "@/lib/rate-limit";
import { compileSnippetCached, serveSnippetCss } from "@/lib/snippets/cache";
import type { SnippetDiagnostic } from "@/lib/snippets/compile";
import { requireActiveUser } from "@/server/authz";
import { publishLiveEvent } from "@/server/live-events";
import {
  attachSnippetToDocument,
  createSnippetForUser,
  deleteSnippetForUser,
  detachSnippetFromDocument,
  getSnippetForUser,
  listDocumentIdsUsingSnippet,
  listDocumentSnippetAttachmentsForOwner,
  listSnippetsForUser,
  reorderDocumentSnippets,
  updateSnippetForUser,
} from "@/server/snippets";
import { upsertUserSetting } from "@/server/user-settings";

/**
 * Tells the user's other open tabs that their snippets (or a document's
 * attached ones) changed: the `settings` live topic
 * (docs/29_LIVE_UPDATES_PLAN.md §2.3), on which they re-read the settings
 * modal and re-render the page, attached snippet CSS included. Only after a
 * write that succeeded.
 */
async function publishSnippetsChanged<T extends { ok: boolean }>(userId: string, result: T): Promise<T> {
  if (result.ok) await publishLiveEvent({ topic: "settings", ids: ["snippets"], users: [userId] });
  return result;
}

/**
 * Tells everyone who can read these documents that the snippet CSS applied to
 * them changed (the `styles` live topic): their open document pages
 * re-render with it (`LiveRouteRefresh` on the document page). The audience is
 * resolved from the ids, as for `docs`.
 */
async function publishDocumentStylesChanged(documentIds: readonly string[]) {
  if (documentIds.length > 0) await publishLiveEvent({ topic: "styles", ids: documentIds });
}

export async function listSnippetsAction() {
  const user = await requireActiveUser();
  return listSnippetsForUser(user.id);
}

export async function getSnippetDetailAction(snippetId: string) {
  const user = await requireActiveUser();
  return getSnippetForUser(user.id, snippetId);
}

export async function createSnippetAction(input: {
  name: string;
  description?: string;
}) {
  const user = await requireActiveUser();
  return publishSnippetsChanged(user.id, await createSnippetForUser(user.id, input));
}

/** Global viewer opt-out: whether to apply CSS styling authored by others. */
export async function setViewerStylingPreferenceAction(apply: boolean) {
  const user = await requireActiveUser();
  await upsertUserSetting({
    userId: user.id,
    namespace: "appearance",
    key: "snippets",
    value: { applyAuthorStyling: apply },
  });
  await publishLiveEvent({ topic: "settings", ids: ["appearance/snippets"], users: [user.id] });
  return { ok: true as const };
}

export async function updateSnippetAction(
  snippetId: string,
  input: { name?: string; description?: string | null; sourceCss?: string },
) {
  const user = await requireActiveUser();
  const result = await updateSnippetForUser(user.id, snippetId, input);
  // A rename or a new description changes no document's styling.
  if (result.ok && input.sourceCss !== undefined) {
    await publishDocumentStylesChanged(await listDocumentIdsUsingSnippet(user.id, snippetId));
  }
  return publishSnippetsChanged(user.id, result);
}

export async function deleteSnippetAction(snippetId: string) {
  const user = await requireActiveUser();
  // Read before: deleting the snippet removes its attachments.
  const documentIds = await listDocumentIdsUsingSnippet(user.id, snippetId);
  const result = await deleteSnippetForUser(user.id, snippetId);
  if (result.ok) await publishDocumentStylesChanged(documentIds);
  return publishSnippetsChanged(user.id, result);
}

/**
 * Compile-only preview for the snippet editor. Never persists; rate-limited per
 * user because CSS parsing is CPU-bearing. Always returns the sanitized result
 * so the author sees exactly what viewers would (including dropped rules).
 */
export async function compileSnippetPreviewAction(sourceCss: string): Promise<{
  ok: boolean;
  css: string;
  diagnostics: SnippetDiagnostic[];
  rateLimited?: boolean;
}> {
  const user = await requireActiveUser();

  const limit = checkRateLimit(
    `snippet-compile:${user.id}`,
    SNIPPET_LIMITS.compileRateLimit,
    SNIPPET_LIMITS.compileRateWindowMs,
  );
  if (!limit.ok) {
    return {
      ok: false,
      css: "",
      diagnostics: [
        {
          severity: "error",
          message: "Too many preview compiles; slow down a moment.",
        },
      ],
      rateLimited: true,
    };
  }

  if (sourceCss.length > SNIPPET_LIMITS.maxSourceBytes * 2) {
    return {
      ok: false,
      css: "",
      diagnostics: [{ severity: "error", message: "Snippet is too large" }],
    };
  }

  // Memoized by source hash: the debounced preview re-sends the same source
  // often. The css is served as viewers get it (with the Live-mode aliases).
  const result = compileSnippetCached(sourceCss);
  return { ...result, css: serveSnippetCss(result.css) };
}

export async function listDocumentSnippetAttachmentsAction(documentId: string) {
  const user = await requireActiveUser();
  return listDocumentSnippetAttachmentsForOwner(user.id, documentId);
}

export async function attachSnippetAction(
  documentId: string,
  snippetId: string,
) {
  const user = await requireActiveUser();
  const result = await attachSnippetToDocument(user.id, documentId, snippetId);
  if (result.ok) {
    revalidatePath(`/docs/${documentId}`);
    await publishDocumentStylesChanged([documentId]);
  }
  return publishSnippetsChanged(user.id, result);
}

export async function detachSnippetAction(
  documentId: string,
  snippetId: string,
) {
  const user = await requireActiveUser();
  const result = await detachSnippetFromDocument(user.id, documentId, snippetId);
  if (result.ok) {
    revalidatePath(`/docs/${documentId}`);
    await publishDocumentStylesChanged([documentId]);
  }
  return publishSnippetsChanged(user.id, result);
}

export async function reorderDocumentSnippetsAction(
  documentId: string,
  orderedSnippetIds: string[],
) {
  const user = await requireActiveUser();
  const result = await reorderDocumentSnippets(
    user.id,
    documentId,
    orderedSnippetIds,
  );
  if (result.ok) {
    revalidatePath(`/docs/${documentId}`);
    await publishDocumentStylesChanged([documentId]);
  }
  return publishSnippetsChanged(user.id, result);
}
